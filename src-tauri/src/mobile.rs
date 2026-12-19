// Bruma for iPhone: the same post-it notebook, full screen.
// No floating windows, menus or shortcuts (they don't exist on mobile). iPhone-specific:
// reminders are scheduled with the system, so they ring even when Bruma is closed.

use crate::store::{self, JsonStore};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_notification::{NotificationExt, PermissionState, Schedule};

struct Shared {
    notes: Mutex<Option<JsonStore>>,
    prefs: Mutex<Option<JsonStore>>,
    startup_error: Option<String>,
    // Reminders that already rang while the app was open (id + time).
    rung: Mutex<HashSet<String>>,
}

fn shared(app: &AppHandle) -> tauri::State<'_, Shared> { app.state::<Shared>() }

fn pref(app: &AppHandle, key: &str) -> Option<Value> {
    shared(app).prefs.lock().unwrap().as_ref().and_then(|p| p.value.get(key).cloned())
}

fn english(app: &AppHandle) -> bool { pref(app, "language").and_then(|v| v.as_str().map(str::to_owned)).as_deref() == Some("en") }

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

// Stable number per note (the system identifies notifications by a number).
fn notification_id(id: &str) -> i32 {
    let mut hash: i32 = 7;
    for byte in id.bytes() { hash = hash.wrapping_mul(31).wrapping_add(byte as i32); }
    hash & 0x7fff_ffff
}

// Schedules a system notification for each future reminder (and removes stale ones).
fn schedule_reminders(app: &AppHandle, state: &Value) {
    let notifier = app.notification();
    let _ = notifier.cancel_all();
    let now = now_ms();
    let due: Vec<&Value> = state["notes"].as_array().into_iter().flatten()
        .filter(|n| n["remindAt"].as_f64().is_some_and(|at| at > now))
        .collect();
    if due.is_empty() { return; }
    if notifier.permission_state().ok() != Some(PermissionState::Granted)
        && notifier.request_permission().ok() != Some(PermissionState::Granted) { return; }
    let title = if english(app) { "Bruma reminds you" } else { "Bruma te recuerda" };
    for note in due {
        let at = note["remindAt"].as_f64().unwrap_or(0.0);
        let Ok(date) = time::OffsetDateTime::from_unix_timestamp_nanos((at as i128) * 1_000_000) else { continue };
        let text: String = note["text"].as_str().unwrap_or("").trim().chars().take(140).collect();
        let body = if text.is_empty() { if english(app) { "(empty note)" } else { "(nota vacía)" }.to_string() } else { text };
        let result = notifier.builder()
            .id(notification_id(note["id"].as_str().unwrap_or("")))
            .title(title)
            .body(body)
            .schedule(Schedule::At { date, repeating: false, allow_while_idle: true })
            .show();
        if let Err(error) = result { eprintln!("No se pudo programar el aviso: {error}"); }
    }
}

// While Bruma is open, the ringing post-it wiggles (same as on desktop).
fn start_ringing(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let state = shared(&app).notes.lock().unwrap().as_ref().map(|n| n.value.clone());
            if let Some(state) = state {
                let now = now_ms();
                for note in state["notes"].as_array().into_iter().flatten() {
                    let (Some(id), Some(at)) = (note["id"].as_str(), note["remindAt"].as_f64()) else { continue };
                    if at <= now && shared(&app).rung.lock().unwrap().insert(format!("{id}@{at}")) {
                        let _ = app.emit("reminder", json!({ "id": id }));
                    }
                }
            }
            tokio::time::sleep(Duration::from_secs(10)).await;
        }
    });
}

#[tauri::command]
fn notes_load(app: AppHandle) -> Value {
    let state = shared(&app);
    let notes = state.notes.lock().unwrap();
    json!({
        "state": notes.as_ref().map(|n| n.value.clone()),
        "mode": "agenda",
        "warning": notes.as_ref().and_then(|n| n.warning.clone()),
        "error": state.startup_error,
        "askLogin": false,
        "shortcut": "",
        "platform": "ios",
        "slice": true,
        "mobile": true,
        "language": pref(&app, "language"),
    })
}

// Reminder fingerprint: notifications are only rescheduled when any of this changes.
static LAST_REMINDERS: Mutex<Option<String>> = Mutex::new(None);
fn reminders_key(state: &Value) -> String {
    let list: Vec<Value> = state["notes"].as_array().into_iter().flatten()
        .filter(|n| n["remindAt"].is_number())
        .map(|n| json!([n["id"], n["remindAt"], n["text"]]))
        .collect();
    Value::Array(list).to_string()
}

// `async`: runs off the main thread, so saving never stalls the screen.
#[tauri::command]
async fn notes_save(app: AppHandle, state: Value) -> Result<bool, String> {
    let saved = {
        let shared_state = shared(&app);
        let mut notes = shared_state.notes.lock().unwrap();
        let error = shared_state.startup_error.clone().unwrap_or_else(|| "No se pueden guardar las notas.".into());
        let notes = notes.as_mut().ok_or(error)?;
        notes.write(&state)?;
        notes.value.clone()
    };
    let key = reminders_key(&saved);
    let changed = {
        let mut last = LAST_REMINDERS.lock().unwrap();
        let changed = last.as_deref() != Some(key.as_str());
        *last = Some(key);
        changed
    };
    if changed {
        let app2 = app.clone();
        tauri::async_runtime::spawn(async move { schedule_reminders(&app2, &saved); });
    }
    Ok(true)
}

// iPhone haptics (Taptic Engine), always on the main thread as UIKit requires.
#[tauri::command]
fn haptic(app: AppHandle, kind: String) {
    #[cfg(target_os = "ios")]
    let _ = app.run_on_main_thread(move || unsafe {
        use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
        match kind.as_str() {
            "success" | "warning" => {
                let generator: Retained<AnyObject> = msg_send![class!(UINotificationFeedbackGenerator), new];
                let kind: isize = if kind == "success" { 0 } else { 1 };
                let _: () = msg_send![&*generator, notificationOccurred: kind];
            }
            "light" => {
                let generator: Retained<AnyObject> = msg_send![class!(UISelectionFeedbackGenerator), new];
                let _: () = msg_send![&*generator, selectionChanged];
            }
            _ => {
                let generator: Retained<AnyObject> = msg_send![class!(UIImpactFeedbackGenerator), new];
                let _: () = msg_send![&*generator, impactOccurred];
            }
        }
    });
    #[cfg(not(target_os = "ios"))]
    let _ = (app, kind);
}

// Personal TestFlight build only (VITE_BRUMA_PERSONAL=1): the face quits the app.
// Apple's QA1561 forbids this in the public App Store build.
#[tauri::command]
fn app_quit() {
    std::process::exit(0);
}

#[tauri::command]
fn app_language(app: AppHandle, value: String) {
    let value = if value == "en" { "en" } else { "es" };
    let state = shared(&app);
    let mut prefs = state.prefs.lock().unwrap();
    if let Some(prefs) = prefs.as_mut() {
        let mut next = prefs.value.clone();
        next["language"] = json!(value);
        let _ = prefs.write(&next);
    }
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();
    let dir = handle.path().app_data_dir()?;
    let (notes, startup_error) = match JsonStore::open(dir.join("notes.json"), store::initial_state(), store::validate_state) {
        Ok(store) => (Some(store), None),
        Err(error) => (None, Some(error)),
    };
    let prefs = JsonStore::open(dir.join("prefs.json"), json!({}), store::validate_object).ok();
    app.manage(Shared { notes: Mutex::new(notes), prefs: Mutex::new(prefs), startup_error, rung: Mutex::new(HashSet::new()) });
    let win = WebviewWindowBuilder::new(&handle, "main", WebviewUrl::App("index.html".into())).build()?;
    // The paper reaches the edges: no iOS insets of its own (the UI already respects
    // the Dynamic Island and home bar with env(safe-area-inset-*)).
    #[cfg(target_os = "ios")]
    win.with_webview(|webview| unsafe {
        use objc2::{msg_send, runtime::AnyObject};
        let view = webview.inner() as *mut AnyObject;
        let scroll: *mut AnyObject = msg_send![view, scrollView];
        let _: () = msg_send![scroll, setContentInsetAdjustmentBehavior: 2isize]; // UIScrollViewContentInsetAdjustmentNever
    })?;
    #[cfg(not(target_os = "ios"))]
    let _ = win;
    start_ringing(&handle);
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![notes_load, notes_save, app_language, haptic, app_quit])
        .setup(setup)
        .run(tauri::generate_context!())
        .expect("No se ha podido iniciar Bruma");
}
