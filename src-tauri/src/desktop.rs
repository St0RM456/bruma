// Desktop Bruma (Mac, Windows, Linux): floating window, menus, shortcuts, post-its on the
// desktop, reminders and local storage. The iPhone version lives in mobile.rs.

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use crate::store::{self, JsonStore, CATEGORY_IDS, COLOR_IDS};
use tauri::menu::{
    AboutMetadata, CheckMenuItem, CheckMenuItemBuilder, Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem,
    SubmenuBuilder,
};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window, WindowEvent, Wry,
};
#[cfg(not(all(target_os = "macos", feature = "appstore")))]
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const MINI: f64 = 76.0;
// The Mac App Store version has no transparent windows (they need a private API):
// the UI fills the whole window, with no margins around it.
const OPAQUE: bool = cfg!(all(target_os = "macos", not(feature = "private-api")));
const DEFAULT_SIZE: (f64, f64) = (380.0, 540.0);
const MIN_SIZE: (f64, f64) = (340.0, 460.0);
// Post-it on the desktop: its own window, with room for the shadow.
const DESK_SIZE: (f64, f64) = (196.0, 164.0);
const CATEGORY_LABELS: [[&str; 4]; 2] = [["Importante", "Por hacer", "Diario", "Estudio"], ["Important", "To do", "Daily", "Study"]];
const COLOR_LABELS: [[&str; 4]; 2] = [
    ["Verde · tranquilo", "Amarillo · normal", "Naranja · importante", "Rojo · urgente"],
    ["Green · relaxed", "Yellow · normal", "Orange · important", "Red · urgent"],
];

// ---------- Language ----------
// Native strings (menus, tray, export) in Spanish and English.
const STRINGS: &[(&str, &str, &str)] = &[
    ("login", "Abrir al iniciar sesión", "Open at login"),
    ("ontop", "Siempre encima de las ventanas", "Always on top"),
    ("slice", "Cortar notas con el ratón", "Slice notes with the mouse"),
    ("language", "Idioma · Language", "Language · Idioma"),
    ("toggle", "Mostrar u ocultar Bruma", "Show or hide Bruma"),
    ("new", "Nueva nota", "New note"),
    ("export", "Exportar notas…", "Export notes…"),
    ("quit", "Salir de Bruma", "Quit Bruma"),
    ("about", "Acerca de Bruma", "About Bruma"),
    ("tagline", "El post-it que no se esconde.", "The sticky note that never hides."),
    ("hide", "Ocultar Bruma", "Hide Bruma"),
    ("hide_others", "Ocultar otros", "Hide Others"),
    ("show_all", "Mostrar todo", "Show All"),
    ("file", "Archivo", "File"),
    ("hide_window", "Ocultar ventana", "Hide Window"),
    ("edit", "Editar", "Edit"),
    ("undo", "Deshacer", "Undo"),
    ("redo", "Rehacer", "Redo"),
    ("cut", "Cortar", "Cut"),
    ("copy", "Copiar", "Copy"),
    ("paste", "Pegar", "Paste"),
    ("select_all", "Seleccionar todo", "Select All"),
    ("find", "Buscar", "Find"),
    ("view", "Ver", "View"),
    ("fold", "Plegar o abrir", "Fold or open"),
    ("window", "Ventana", "Window"),
    ("move_to", "Mover a", "Move to"),
    ("color", "Importancia", "Importance"),
    ("mark_pending", "Marcar como pendiente", "Mark as not done"),
    ("complete", "Completar tarea", "Complete task"),
    ("up", "Subir", "Move up"),
    ("down", "Bajar", "Move down"),
    ("delete", "Eliminar nota", "Delete note"),
    ("to_desk", "Sacar al escritorio", "Put on the desktop"),
    ("reminder_title", "Bruma te recuerda", "Bruma reminds you"),
    ("pending_one", "1 tarea pendiente", "1 task left"),
    ("pending_many", "tareas pendientes", "tasks left"),
    ("md_title", "# Mis notas de Bruma", "# My Bruma notes"),
    ("md_empty_note", "(nota vacía)", "(empty note)"),
    ("md_none", "Todavía no hay notas.", "No notes yet."),
    ("export_title", "Exportar notas", "Export notes"),
    ("export_file", "Bruma-notas.md", "Bruma-notes.md"),
    ("export_filter", "Texto (Markdown)", "Text (Markdown)"),
    ("export_error", "No se han podido exportar las notas", "The notes couldn't be exported"),
];

fn lang(app: &AppHandle) -> usize { if pref(app, "language").and_then(|v| v.as_str().map(str::to_owned)).as_deref() == Some("en") { 1 } else { 0 } }
fn tr(app: &AppHandle, key: &str) -> &'static str {
    let i = lang(app);
    STRINGS.iter().find(|(k, _, _)| *k == key).map(|(_, es, en)| if i == 1 { *en } else { *es }).unwrap_or("")
}

fn set_language(app: &AppHandle, value: &str) {
    let value = if value == "en" { "en" } else { "es" };
    save_prefs(app, json!({ "language": value }));
    if cfg!(target_os = "macos") {
        if let Ok(menu) = build_menu(app) { let _ = app.set_menu(menu); }
    } else if let (Some(tray), Ok(menu)) = (app.tray_by_id("main"), tray_menu(app)) {
        let _ = tray.set_menu(Some(menu));
    }
    let current = shared(app).inner.lock().unwrap().notes.as_ref().map(|n| n.value.clone());
    if let Some(state) = current { update_badge(app, &state); }
    let _ = app.emit("menu", json!({ "action": "language", "value": value }));
}

fn language_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Submenu<Wry>> {
    let current = lang(app);
    SubmenuBuilder::new(app, tr(app, "language"))
        .item(&CheckMenuItemBuilder::with_id("lang:es", "Español").checked(current == 0).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("lang:en", "English").checked(current == 1).build(app)?)
        .build()
}

#[derive(Clone, Copy, Debug)]
struct Rect { x: f64, y: f64, w: f64, h: f64 }

struct Inner {
    notes: Option<JsonStore>,
    startup_error: Option<String>,
    prefs: Option<JsonStore>,
    mode: String,
    expanded: (f64, f64),
    animating: bool,
    quitting: bool,
    shown: bool,
    menu_login: Option<CheckMenuItem<Wry>>,
    menu_top: Option<CheckMenuItem<Wry>>,
    menu_slice: Option<CheckMenuItem<Wry>>,
}

struct Shared {
    inner: Mutex<Inner>,
    bounds_generation: AtomicU64,
    // Each desktop post-it saves its position a moment after it stops moving.
    desk_generation: Mutex<HashMap<String, u64>>,
    // Reminders already shown (id + time), so they don't repeat.
    fired: Mutex<HashSet<String>>,
    testing: bool,
}

fn shared(app: &AppHandle) -> tauri::State<'_, Shared> { app.state::<Shared>() }

// Small startup log (bruma.log next to the notes) to diagnose problems on users' machines.
static LOG_FILE: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
pub fn log(msg: &str) {
    let Some(path) = LOG_FILE.get() else { return };
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{} {msg}", now_ms() as u64);
    }
}
fn main_window(app: &AppHandle) -> Option<WebviewWindow> { app.get_webview_window("main") }
fn pref(app: &AppHandle, key: &str) -> Option<Value> {
    shared(app).inner.lock().unwrap().prefs.as_ref().and_then(|p| p.value.get(key).cloned())
}
fn save_prefs(app: &AppHandle, patch: Value) {
    let state = shared(app);
    let mut inner = state.inner.lock().unwrap();
    if let Some(prefs) = inner.prefs.as_mut() {
        let mut next = prefs.value.clone();
        if let (Some(target), Some(source)) = (next.as_object_mut(), patch.as_object()) {
            for (k, v) in source { target.insert(k.clone(), v.clone()); }
        }
        if let Err(error) = prefs.write(&next) { eprintln!("No se pudieron guardar las preferencias: {error}"); }
    }
}

// ---------- Geometry (logical coordinates, as in the previous version) ----------

fn work_areas(app: &AppHandle) -> Vec<Rect> {
    app.available_monitors().unwrap_or_default().iter().map(|m| {
        let s = m.scale_factor();
        let area = m.work_area();
        Rect { x: area.position.x as f64 / s, y: area.position.y as f64 / s, w: area.size.width as f64 / s, h: area.size.height as f64 / s }
    }).collect()
}

fn fit_bounds(app: &AppHandle, r: Rect) -> Rect {
    let areas = work_areas(app);
    let (cx, cy) = (r.x + r.w / 2.0, r.y + r.h / 2.0);
    let overlap = |a: &Rect| ((r.x + r.w).min(a.x + a.w) - r.x.max(a.x)).max(0.0) * ((r.y + r.h).min(a.y + a.h) - r.y.max(a.y)).max(0.0);
    let area = areas.iter().find(|a| cx >= a.x && cx < a.x + a.w && cy >= a.y && cy < a.y + a.h)
        .or_else(|| areas.iter().max_by(|a, b| overlap(a).total_cmp(&overlap(b))))
        .copied()
        .unwrap_or(Rect { x: 0.0, y: 0.0, w: 1440.0, h: 900.0 });
    let w = r.w.min(area.w);
    let h = r.h.min(area.h);
    Rect {
        x: r.x.min(area.x + area.w - w).max(area.x).round(),
        y: r.y.min(area.y + area.h - h).max(area.y).round(),
        w: w.round(),
        h: h.round(),
    }
}

fn window_rect(win: &WebviewWindow) -> Rect {
    let s = win.scale_factor().unwrap_or(1.0);
    let pos = win.outer_position().map(|p| p.to_logical::<f64>(s)).unwrap_or(LogicalPosition::new(0.0, 0.0));
    let size = win.inner_size().map(|p| p.to_logical::<f64>(s)).unwrap_or(LogicalSize::new(DEFAULT_SIZE.0, DEFAULT_SIZE.1));
    Rect { x: pos.x, y: pos.y, w: size.width, h: size.height }
}

fn set_rect(win: &WebviewWindow, r: Rect) {
    let _ = win.set_size(LogicalSize::new(r.w, r.h));
    let _ = win.set_position(LogicalPosition::new(r.x, r.y));
}

fn save_bounds(app: &AppHandle) {
    let Some(win) = main_window(app) else { return };
    let r = window_rect(&win);
    let (mode, expanded) = {
        let state = shared(app);
        let mut inner = state.inner.lock().unwrap();
        if inner.animating { return; }
        if inner.mode == "agenda" { inner.expanded = (r.w, r.h); }
        (inner.mode.clone(), inner.expanded)
    };
    save_prefs(app, json!({
        "bounds": { "x": r.x, "y": r.y, "width": r.w, "height": r.h },
        "expandedSize": { "width": expanded.0, "height": expanded.1 },
        "mode": mode,
    }));
}

// ---------- Window ----------

fn show_window(app: &AppHandle) {
    if let Some(win) = main_window(app) {
        let was_hidden = !win.is_visible().unwrap_or(true);
        let shown = win.show();
        log(&format!("show_window {:?}", shown.err()));
        let _ = win.set_focus();
        // The UI uses this so the face hands out a post-it every time Bruma opens.
        if was_hidden { let _ = app.emit("shown", ()); }
    }
}

fn toggle_window(app: &AppHandle) {
    if let Some(win) = main_window(app) {
        let focused = win.is_focused().unwrap_or(false) || !cfg!(target_os = "macos");
        if win.is_visible().unwrap_or(false) && focused { let _ = win.hide(); }
        else { show_window(app); }
    }
}

fn always_on_top(app: &AppHandle) -> bool {
    pref(app, "alwaysOnTop").and_then(|v| v.as_bool()).unwrap_or(true)
}

fn apply_always_on_top(win: &WebviewWindow, value: bool) {
    let _ = win.set_always_on_top(value);
    let _ = win.set_visible_on_all_workspaces(value);
    float_over_fullscreen(win, value);
}

fn set_always_on_top(app: &AppHandle, value: bool) {
    if let Some(win) = main_window(app) { apply_always_on_top(&win, value); }
    for win in desk_windows(app) { apply_always_on_top(&win, value); }
    save_prefs(app, json!({ "alwaysOnTop": value }));
    if let Some(item) = shared(app).inner.lock().unwrap().menu_top.as_ref() { let _ = item.set_checked(value); }
}

// Slice notes by swiping the mouse (on by default; can be turned off in the menu).
fn slice_enabled(app: &AppHandle) -> bool {
    pref(app, "sliceNotes").and_then(|v| v.as_bool()).unwrap_or(true)
}

fn set_slice_enabled(app: &AppHandle, value: bool) {
    save_prefs(app, json!({ "sliceNotes": value }));
    if let Some(item) = shared(app).inner.lock().unwrap().menu_slice.as_ref() { let _ = item.set_checked(value); }
    let _ = app.emit("menu", json!({ "action": "slice", "value": value }));
}

// In development and tests the real system login item is never touched.
fn login_available(app: &AppHandle) -> bool { !cfg!(debug_assertions) && !shared(app).testing }

// The Mac App Store doesn't allow LaunchAgents: SMAppService (macOS 13+) is used there,
// which also shows up in System Settings > General > Login Items.
#[cfg(all(target_os = "macos", feature = "appstore"))]
mod login_item {
    use objc2_service_management::{SMAppService, SMAppServiceStatus};
    pub fn enabled() -> bool { unsafe { SMAppService::mainAppService().status() == SMAppServiceStatus::Enabled } }
    pub fn set(value: bool) -> Result<(), String> {
        let service = unsafe { SMAppService::mainAppService() };
        let result = unsafe { if value { service.registerAndReturnError() } else { service.unregisterAndReturnError() } };
        result.map_err(|error| error.localizedDescription().to_string())
    }
}
#[cfg(not(all(target_os = "macos", feature = "appstore")))]
mod login_item {
    pub fn enabled() -> Option<bool> { None }
}

#[cfg(all(target_os = "macos", feature = "appstore"))]
fn system_login(_app: &AppHandle) -> bool { login_item::enabled() }
#[cfg(not(all(target_os = "macos", feature = "appstore")))]
fn system_login(app: &AppHandle) -> bool { login_item::enabled().unwrap_or_else(|| app.autolaunch().is_enabled().unwrap_or(false)) }

#[cfg(all(target_os = "macos", feature = "appstore"))]
fn set_system_login(_app: &AppHandle, value: bool) -> Result<(), String> { login_item::set(value) }
#[cfg(not(all(target_os = "macos", feature = "appstore")))]
fn set_system_login(app: &AppHandle, value: bool) -> Result<(), String> {
    (if value { app.autolaunch().enable() } else { app.autolaunch().disable() }).map_err(|e| e.to_string())
}

fn open_at_login(app: &AppHandle) -> bool {
    if login_available(app) { system_login(app) }
    else { pref(app, "openAtLogin").and_then(|v| v.as_bool()).unwrap_or(false) }
}

fn set_open_at_login(app: &AppHandle, value: bool) {
    if login_available(app) {
        if let Err(error) = set_system_login(app, value) { eprintln!("Could not change open-at-login: {error}"); }
    }
    save_prefs(app, json!({ "openAtLogin": value, "askedLogin": true }));
    if let Some(item) = shared(app).inner.lock().unwrap().menu_login.as_ref() { let _ = item.set_checked(value); }
}

fn update_badge(app: &AppHandle, state: &Value) {
    let pending = state["notes"].as_array().map(|notes| notes.iter()
        .filter(|n| n["category"] == "todo" && n["completed"] == false).count()).unwrap_or(0);
    if cfg!(target_os = "macos") {
        if let Some(win) = main_window(app) {
            let _ = win.set_badge_count(if pending > 0 { Some(pending as i64) } else { None });
        }
    }
    // Windows has no icon badge: the count is shown when hovering the tray icon.
    if let Some(tray) = app.tray_by_id("main") {
        let tip = match pending { 0 => "Bruma".to_string(), 1 => format!("Bruma · {}", tr(app, "pending_one")), n => format!("Bruma · {n} {}", tr(app, "pending_many")) };
        let _ = tray.set_tooltip(Some(tip));
    }
}

fn shortcut_label(app: &AppHandle) -> &'static str {
    if cfg!(target_os = "macos") { "⌘⇧B" } else if lang(app) == 1 { "Ctrl+Shift+B" } else { "Ctrl+Mayús+B" }
}

// ---------- Post-its on the desktop ----------
// A note with `desk: { x, y }` lives outside the notebook, in its own floating window,
// fixed in place on screen (on top of everything if Bruma is). The notebook still
// owns the notes: these windows only display them and request changes.

const DESK_PREFIX: &str = "desk-";

fn desk_windows(app: &AppHandle) -> Vec<WebviewWindow> {
    app.webview_windows().into_iter().filter(|(label, _)| label.starts_with(DESK_PREFIX)).map(|(_, w)| w).collect()
}

fn label_ok(id: &str) -> bool { !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') }

// Opens missing windows and closes those whose notes went back to the notebook or were deleted.
fn sync_desk(app: &AppHandle) {
    let state = shared(app).inner.lock().unwrap().notes.as_ref().map(|n| n.value.clone());
    let Some(state) = state else { return };
    let mut wanted: HashMap<String, (f64, f64)> = HashMap::new();
    for note in state["notes"].as_array().into_iter().flatten() {
        let id = note["id"].as_str().unwrap_or("");
        if let (true, Some(x), Some(y)) = (label_ok(id), note["desk"]["x"].as_f64(), note["desk"]["y"].as_f64()) {
            wanted.insert(format!("{DESK_PREFIX}{id}"), (x, y));
        }
    }
    for win in desk_windows(app) {
        if !wanted.contains_key(win.label()) { let _ = win.destroy(); }
    }
    let top = always_on_top(app);
    for (label, (x, y)) in wanted {
        if app.get_webview_window(&label).is_some() { continue; }
        let r = fit_bounds(app, Rect { x, y, w: DESK_SIZE.0, h: DESK_SIZE.1 });
        let built = transparent(WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into())))
            .title("Bruma")
            .decorations(false)
            .shadow(OPAQUE)
            .always_on_top(top)
            .visible_on_all_workspaces(top)
            .skip_taskbar(true)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .fullscreen(false)
            .accept_first_mouse(true)
            .focused(false)
            .inner_size(r.w, r.h)
            .position(r.x, r.y)
            .build();
        match built {
            Ok(win) => float_over_fullscreen(&win, top),
            Err(error) => eprintln!("No se pudo sacar el post-it al escritorio: {error}"),
        }
    }
}

fn sync_desk_later(app: &AppHandle) {
    let app = app.clone();
    // Creating windows from a synchronous command deadlocks on Windows: do it separately.
    tauri::async_runtime::spawn(async move { sync_desk(&app); });
}

// Screen point from a point in the notebook (may be outside it),
// adjusted so the post-it fits entirely on some monitor.
#[tauri::command]
fn desk_point(app: AppHandle, x: f64, y: f64) -> Result<Value, String> {
    if !x.is_finite() || !y.is_finite() { return Err("Invalid point.".into()); }
    let win = main_window(&app).ok_or("Sin ventana.")?;
    let r = window_rect(&win);
    let spot = fit_bounds(&app, Rect { x: r.x + x, y: r.y + y, w: DESK_SIZE.0, h: DESK_SIZE.1 });
    Ok(json!({ "x": spot.x, "y": spot.y }))
}

#[tauri::command]
fn desk_load(app: AppHandle) -> Value {
    let state = shared(&app).inner.lock().unwrap().notes.as_ref().map(|n| n.value.clone());
    json!({ "state": state, "language": pref(&app, "language"), "platform": std::env::consts::OS, "opaque": OPAQUE })
}

// A desktop post-it requests a change: the notebook applies it and saves it.
#[tauri::command]
fn desk_edit(app: AppHandle, id: String, patch: Value) -> Result<(), String> {
    let allowed = ["text", "completed", "desk"];
    let object = patch.as_object().ok_or("Invalid change.")?;
    if object.keys().any(|k| !allowed.contains(&k.as_str())) { return Err("Invalid change.".into()); }
    app.emit_to("main", "desk-edit", json!({ "id": id, "patch": patch })).map_err(|e| e.to_string())
}

fn desk_moved(app: &AppHandle, window: &Window) {
    let label = window.label().to_string();
    let generation = {
        let state = shared(app);
        let mut map = state.desk_generation.lock().unwrap();
        let entry = map.entry(label.clone()).or_insert(0);
        *entry += 1;
        *entry
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if shared(&app).desk_generation.lock().unwrap().get(&label) != Some(&generation) { return; }
        let Some(win) = app.get_webview_window(&label) else { return };
        let r = window_rect(&win);
        let id = &label[DESK_PREFIX.len()..];
        let _ = app.emit_to("main", "desk-edit", json!({ "id": id, "patch": { "desk": { "x": r.x, "y": r.y } } }));
    });
}

// ---------- Reminders ----------
// A note with `remindAt` (milliseconds) fires at that time: system notification,
// Bruma shows up and the post-it wiggles so you see it. All local: the app checks it itself.

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

fn check_reminders(app: &AppHandle) {
    let state = shared(app).inner.lock().unwrap().notes.as_ref().map(|n| n.value.clone());
    let Some(state) = state else { return };
    let now = now_ms();
    for note in state["notes"].as_array().into_iter().flatten() {
        let (Some(id), Some(at)) = (note["id"].as_str(), note["remindAt"].as_f64()) else { continue };
        if at > now { continue; }
        let key = format!("{id}@{at}");
        if !shared(app).fired.lock().unwrap().insert(key) { continue; }
        let text: String = note["text"].as_str().unwrap_or("").trim().chars().take(140).collect();
        let body = if text.is_empty() { tr(app, "md_empty_note").to_string() } else { text };
        if let Err(error) = app.notification().builder().title(tr(app, "reminder_title")).body(body).show() {
            eprintln!("No se pudo mostrar el aviso: {error}");
        }
        // Desktop notes are already visible; notebook ones open the notebook.
        if note["desk"].is_null() { show_window(app); }
        let _ = app.emit("reminder", json!({ "id": id }));
    }
}

fn start_reminders(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            check_reminders(&app);
            tokio::time::sleep(Duration::from_secs(10)).await;
        }
    });
}

// ---------- Above full-screen apps (Mac) ----------
// With "always on top", Bruma and its post-its also appear next to full-screen apps.
#[cfg(target_os = "macos")]
fn float_over_fullscreen(win: &WebviewWindow, value: bool) {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};
    let Ok(ptr) = win.ns_window() else { return };
    let ptr = ptr as usize;
    let _ = win.run_on_main_thread(move || {
        // SAFETY: Tauri provides this window's NSWindow and it's used on the main thread.
        let ns: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
        let extra = NSWindowCollectionBehavior::FullScreenAuxiliary | NSWindowCollectionBehavior::CanJoinAllSpaces;
        let behavior = ns.collectionBehavior();
        ns.setCollectionBehavior(if value { behavior | extra } else { behavior & !extra });
    });
}
#[cfg(not(target_os = "macos"))]
fn float_over_fullscreen(_win: &WebviewWindow, _value: bool) {}

// ---------- Export ----------

fn to_markdown(app: &AppHandle, state: &Value) -> String {
    let mut out = format!("{}\n\n", tr(app, "md_title"));
    let mut any = false;
    for (id, label) in CATEGORY_IDS.iter().zip(CATEGORY_LABELS[lang(app)]) {
        let notes: Vec<&Value> = state["notes"].as_array().into_iter().flatten().filter(|n| n["category"] == *id).collect();
        if notes.is_empty() { continue; }
        any = true;
        out.push_str(&format!("## {label}\n\n"));
        for n in notes {
            let text = n["text"].as_str().unwrap_or("").trim().replace('\n', "\n  ");
            let text = if text.is_empty() { tr(app, "md_empty_note").to_string() } else { text };
            if *id == "todo" {
                out.push_str(&format!("- [{}] {text}\n", if n["completed"] == true { "x" } else { " " }));
            } else {
                out.push_str(&format!("- {text}\n"));
            }
        }
        out.push('\n');
    }
    if !any { out.push_str(tr(app, "md_none")); out.push('\n'); }
    out
}

fn export_notes(app: &AppHandle) -> Result<bool, String> {
    let state = shared(app).inner.lock().unwrap().notes.as_ref().map(|n| n.value.clone()).ok_or("No hay notas que exportar.")?;
    let documents = app.path().document_dir().unwrap_or_else(|_| PathBuf::from("."));
    let Some(target) = app.dialog().file()
        .set_title(tr(app, "export_title"))
        .set_directory(documents)
        .set_file_name(tr(app, "export_file"))
        .add_filter(tr(app, "export_filter"), &["md"])
        .blocking_save_file() else { return Ok(false) };
    let path = target.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, to_markdown(app, &state)).map_err(|e| e.to_string())?;
    Ok(true)
}

// ---------- Menus ----------

fn emit_menu(app: &AppHandle, action: &str, value: Value) {
    show_window(app);
    let _ = app.emit("menu", json!({ "action": action, "value": value }));
}

fn check_items(app: &AppHandle, accelerators: bool) -> tauri::Result<(CheckMenuItem<Wry>, CheckMenuItem<Wry>, CheckMenuItem<Wry>)> {
    let login = CheckMenuItemBuilder::with_id("login", tr(app, "login")).checked(open_at_login(app)).build(app)?;
    let mut top = CheckMenuItemBuilder::with_id("ontop", tr(app, "ontop")).checked(always_on_top(app));
    if accelerators { top = top.accelerator("CmdOrCtrl+Shift+T"); }
    let top = top.build(app)?;
    let slice = CheckMenuItemBuilder::with_id("slice", tr(app, "slice")).checked(slice_enabled(app)).build(app)?;
    let state = shared(app);
    let mut inner = state.inner.lock().unwrap();
    inner.menu_login = Some(login.clone());
    inner.menu_top = Some(top.clone());
    inner.menu_slice = Some(slice.clone());
    Ok((login, top, slice))
}

// Windows and Linux: system tray icon. When hidden, Bruma disappears from the
// taskbar, so this icon is the way to bring it back (besides the shortcut).
fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let (login, top, slice) = check_items(app, false)?;
    let item = |id: &str, label: &str| MenuItemBuilder::with_id(id, label).build(app);
    MenuBuilder::new(app)
        .item(&item("toggle-window", &format!("{} ({})", tr(app, "toggle"), shortcut_label(app)))?)
        .item(&item("new-note", tr(app, "new"))?)
        .item(&item("export", tr(app, "export"))?)
        .separator()
        .item(&login).item(&top).item(&slice)
        .item(&language_menu(app)?)
        .separator()
        .item(&item("quit", tr(app, "quit"))?)
        .build()
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = tray_menu(app)?;
    let mut tray = TrayIconBuilder::with_id("main").tooltip("Bruma").menu(&menu).show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                toggle_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() { tray = tray.icon(icon.clone()); }
    tray.build(app)?;
    Ok(())
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let (login, top, slice) = check_items(app, true)?;
    let item = |id: &str, label: &str, accel: Option<&str>| {
        let mut builder = MenuItemBuilder::with_id(id, label);
        if let Some(a) = accel { builder = builder.accelerator(a); }
        builder.build(app)
    };
    let about = PredefinedMenuItem::about(app, Some(tr(app, "about")), Some(AboutMetadata {
        name: Some("Bruma".into()),
        version: Some(app.package_info().version.to_string()),
        comments: Some(tr(app, "tagline").into()),
        ..Default::default()
    }))?;
    let bruma = SubmenuBuilder::new(app, "Bruma")
        .item(&about).separator()
        .item(&login).item(&top).item(&slice).item(&language_menu(app)?).separator()
        .item(&PredefinedMenuItem::hide(app, Some(tr(app, "hide")))?)
        .item(&PredefinedMenuItem::hide_others(app, Some(tr(app, "hide_others")))?)
        .item(&PredefinedMenuItem::show_all(app, Some(tr(app, "show_all")))?)
        .separator()
        .item(&item("quit", tr(app, "quit"), Some("CmdOrCtrl+Q"))?)
        .build()?;
    let file = SubmenuBuilder::new(app, tr(app, "file"))
        .item(&item("new-note", tr(app, "new"), Some("CmdOrCtrl+N"))?)
        .item(&item("export", tr(app, "export"), Some("CmdOrCtrl+Shift+E"))?)
        .separator()
        .item(&item("hide-window", tr(app, "hide_window"), Some("CmdOrCtrl+W"))?)
        .build()?;
    // Undo works for text and also brings back deleted notes.
    let edit = SubmenuBuilder::new(app, tr(app, "edit"))
        .item(&item("undo", tr(app, "undo"), Some("CmdOrCtrl+Z"))?)
        .item(&PredefinedMenuItem::redo(app, Some(tr(app, "redo")))?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, Some(tr(app, "cut")))?)
        .item(&PredefinedMenuItem::copy(app, Some(tr(app, "copy")))?)
        .item(&PredefinedMenuItem::paste(app, Some(tr(app, "paste")))?)
        .item(&PredefinedMenuItem::select_all(app, Some(tr(app, "select_all")))?)
        .separator()
        .item(&item("find", tr(app, "find"), Some("CmdOrCtrl+F"))?)
        .build()?;
    let mut view = SubmenuBuilder::new(app, tr(app, "view"));
    for (index, (id, label)) in CATEGORY_IDS.iter().zip(CATEGORY_LABELS[lang(app)]).enumerate() {
        view = view.item(&item(&format!("tab:{id}"), label, Some(&format!("CmdOrCtrl+{}", index + 1)))?);
    }
    let view = view.separator().item(&item("toggle-mode", tr(app, "fold"), Some("CmdOrCtrl+Shift+M"))?).build()?;
    let window = SubmenuBuilder::new(app, tr(app, "window"))
        .item(&item("toggle-window", &format!("{} ({})", tr(app, "toggle"), shortcut_label(app)), None)?)
        .build()?;
    MenuBuilder::new(app).items(&[&bruma, &file, &edit, &view, &window]).build()
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "login" => { let value = !open_at_login(app); set_open_at_login(app, value); }
        "ontop" => { let value = !always_on_top(app); set_always_on_top(app, value); }
        "slice" => { let value = !slice_enabled(app); set_slice_enabled(app, value); }
        "quit" => emit_menu(app, "quit", Value::Null),
        "new-note" | "undo" | "find" | "toggle-mode" => emit_menu(app, id, Value::Null),
        "export" => {
            let app = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                if let Err(error) = export_notes(&app) {
                    app.dialog().message(format!("{}: {error}", tr(&app, "export_error"))).blocking_show();
                }
            });
        }
        "hide-window" => { if let Some(win) = main_window(app) { let _ = win.hide(); } }
        "toggle-window" => toggle_window(app),
        _ if id.starts_with("lang:") => set_language(app, &id[5..]),
        _ if id.starts_with("tab:") => emit_menu(app, "tab", json!(&id[4..])),
        _ if id.starts_with("note:") => { let _ = app.emit("menu", json!({ "action": "note", "value": &id[5..] })); }
        _ => {}
    }
}

// ---------- Commands called by the UI ----------

#[tauri::command]
fn notes_load(app: AppHandle) -> Value {
    let state = shared(&app);
    let slice = slice_enabled(&app);
    let language = pref(&app, "language");
    // Read before taking the lock: shortcut_label() locks the same state on Windows/Linux
    // (that re-lock froze Bruma on Windows at startup).
    let shortcut = shortcut_label(&app);
    log("notes_load");
    let (payload, first) = {
        let mut inner = state.inner.lock().unwrap();
        let first = !inner.shown;
        inner.shown = true;
        let asked = inner.prefs.as_ref().and_then(|p| p.value.get("askedLogin")).and_then(Value::as_bool).unwrap_or(false);
        (json!({
            "state": inner.notes.as_ref().map(|n| n.value.clone()),
            "mode": inner.mode,
            "warning": inner.notes.as_ref().and_then(|n| n.warning.clone()),
            "error": inner.startup_error,
            "askLogin": !asked,
            "shortcut": shortcut,
            "platform": std::env::consts::OS,
            "slice": slice,
            "language": language,
            "opaque": OPAQUE,
        }), first)
    };
    if first { show_window(&app); }
    payload
}

#[tauri::command]
fn notes_save(app: AppHandle, state: Value) -> Result<bool, String> {
    let saved = {
        let shared_state = shared(&app);
        let mut inner = shared_state.inner.lock().unwrap();
        let error = inner.startup_error.clone().unwrap_or_else(|| "No se pueden guardar las notas.".into());
        let notes = inner.notes.as_mut().ok_or(error)?;
        notes.write(&state)?;
        notes.value.clone()
    };
    update_badge(&app, &saved);
    for win in desk_windows(&app) { let _ = win.emit("notes-changed", &saved); }
    sync_desk_later(&app);
    Ok(true)
}

#[tauri::command]
async fn notes_export(app: AppHandle) -> Result<bool, String> { export_notes(&app) }

#[tauri::command]
async fn note_menu(app: AppHandle, category: String, index: usize, total: usize, completed: bool) -> Result<(), String> {
    let win = main_window(&app).ok_or("Sin ventana.")?;
    let e = |error: tauri::Error| error.to_string();
    let item = |id: &str, label: &str, enabled: bool| MenuItemBuilder::with_id(format!("note:{id}"), label).enabled(enabled).build(&app);
    let mut move_to = SubmenuBuilder::new(&app, tr(&app, "move_to"));
    for (id, label) in CATEGORY_IDS.iter().zip(CATEGORY_LABELS[lang(&app)]) {
        move_to = move_to.item(&item(&format!("move:{id}"), label, *id != category).map_err(e)?);
    }
    let mut color = SubmenuBuilder::new(&app, tr(&app, "color"));
    for (id, label) in COLOR_IDS.iter().zip(COLOR_LABELS[lang(&app)]) {
        color = color.item(&item(&format!("color:{id}"), label, true).map_err(e)?);
    }
    let mut menu = MenuBuilder::new(&app);
    if category == "todo" {
        menu = menu.item(&item("toggle", if completed { tr(&app, "mark_pending") } else { tr(&app, "complete") }, true).map_err(e)?).separator();
    }
    let menu = menu
        .item(&item("up", tr(&app, "up"), index > 0).map_err(e)?)
        .item(&item("down", tr(&app, "down"), index + 1 < total).map_err(e)?)
        .separator()
        .item(&move_to.build().map_err(e)?)
        .item(&color.build().map_err(e)?)
        .item(&item("desk", tr(&app, "to_desk"), true).map_err(e)?)
        .separator()
        .item(&item("delete", tr(&app, "delete"), true).map_err(e)?)
        .build().map_err(e)?;
    win.popup_menu(&menu).map_err(e)
}

#[tauri::command]
async fn window_mode(app: AppHandle, mode: String, reduced_motion: Option<bool>) -> Result<String, String> {
    if mode != "mini" && mode != "agenda" { return Err("Invalid mode.".into()); }
    let win = main_window(&app).ok_or("Sin ventana.")?;
    let from = window_rect(&win);
    let size = {
        let state = shared(&app);
        let mut inner = state.inner.lock().unwrap();
        if inner.mode == mode || inner.animating { return Ok(inner.mode.clone()); }
        if inner.mode == "agenda" { inner.expanded = (from.w, from.h); }
        inner.animating = true;
        inner.mode = mode.clone();
        if mode == "mini" { (MINI, MINI) } else { inner.expanded }
    };
    // Anchor to the right edge and fit to the monitor the widget is on.
    let target = fit_bounds(&app, Rect { x: from.x + from.w - size.0, y: from.y, w: size.0, h: size.1 });
    let _ = win.set_min_size(Some(LogicalSize::new(MINI, MINI)));
    let _ = app.emit("mode-changed", &mode);
    if reduced_motion.unwrap_or(false) {
        set_rect(&win, target);
    } else {
        let start = std::time::Instant::now();
        loop {
            let progress = (start.elapsed().as_secs_f64() / 0.19).min(1.0);
            let ease = 1.0 - (1.0 - progress).powi(3);
            let lerp = |a: f64, b: f64| (a + (b - a) * ease).round();
            set_rect(&win, Rect { x: lerp(from.x, target.x), y: lerp(from.y, target.y), w: lerp(from.w, target.w), h: lerp(from.h, target.h) });
            if progress >= 1.0 { break; }
            tokio::time::sleep(Duration::from_millis(16)).await;
        }
    }
    shared(&app).inner.lock().unwrap().animating = false;
    let agenda = mode == "agenda";
    let _ = win.set_resizable(agenda);
    let min = if agenda { MIN_SIZE } else { (MINI, MINI) };
    let _ = win.set_min_size(Some(LogicalSize::new(min.0, min.1)));
    save_bounds(&app);
    Ok(mode)
}

#[tauri::command]
fn window_resize(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    {
        let state = shared(&app);
        let inner = state.inner.lock().unwrap();
        if inner.mode != "agenda" || inner.animating { return Ok(()); }
    }
    if !width.is_finite() || !height.is_finite() { return Err("Invalid size.".into()); }
    let win = main_window(&app).ok_or("Sin ventana.")?;
    let r = window_rect(&win);
    set_rect(&win, fit_bounds(&app, Rect { x: r.x, y: r.y, w: width.round().max(MIN_SIZE.0), h: height.round().max(MIN_SIZE.1) }));
    Ok(())
}

#[tauri::command]
fn window_hide(app: AppHandle) { if let Some(win) = main_window(&app) { let _ = win.hide(); } }

#[tauri::command]
fn app_login(app: AppHandle, value: bool) { set_open_at_login(&app, value); }

#[tauri::command]
fn app_language(app: AppHandle, value: String) { set_language(&app, &value); }

#[tauri::command]
fn app_toggle_top(app: AppHandle) { let value = !always_on_top(&app); set_always_on_top(&app, value); }

#[tauri::command]
fn app_quit(app: AppHandle) {
    save_bounds(&app);
    shared(&app).inner.lock().unwrap().quitting = true;
    app.exit(0);
}

// ---------- Startup ----------

type Builder<'a> = WebviewWindowBuilder<'a, Wry, AppHandle>;
#[cfg(any(not(target_os = "macos"), feature = "private-api"))]
fn transparent(builder: Builder<'_>) -> Builder<'_> { builder.transparent(true) }
// No transparency: yellow paper background while the UI loads.
#[cfg(not(any(not(target_os = "macos"), feature = "private-api")))]
fn transparent(builder: Builder<'_>) -> Builder<'_> { builder.background_color(tauri::window::Color(255, 228, 81, 255)) }

fn data_dir(app: &AppHandle, testing: bool) -> PathBuf {
    // Tests use a temporary profile, never personal notes.
    if testing { return PathBuf::from(std::env::var("BRUMA_DATA_DIR").unwrap()); }
    // Same folder as the previous version: notes are still there after updating.
    app.path().config_dir().unwrap_or_else(|_| PathBuf::from(".")).join("Bruma")
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();
    let testing = cfg!(debug_assertions) && std::env::var("BRUMA_DATA_DIR").is_ok();
    let dir = data_dir(&handle, testing);
    let _ = std::fs::create_dir_all(&dir);
    let log_path = dir.join("bruma.log");
    // Keep only the latest run.
    let _ = std::fs::remove_file(&log_path);
    let _ = LOG_FILE.set(log_path);
    log(&format!("start {} {} {}", env!("CARGO_PKG_VERSION"), std::env::consts::OS, std::env::consts::ARCH));
    let (notes, startup_error) = match JsonStore::open(dir.join("notes.json"), store::initial_state(), store::validate_state) {
        Ok(store) => (Some(store), None),
        Err(error) => (None, Some(error)),
    };
    let prefs = JsonStore::open(dir.join("window.json"), json!({}), store::validate_object)
        .map_err(|error| eprintln!("{error}")).ok();
    let saved = prefs.as_ref().map(|p| p.value.clone()).unwrap_or(json!({}));
    let mode = if saved["mode"] == "mini" { "mini" } else { "agenda" }.to_string();
    let expanded = match (saved["expandedSize"]["width"].as_f64(), saved["expandedSize"]["height"].as_f64()) {
        (Some(w), Some(h)) => (w.max(MIN_SIZE.0), h.max(MIN_SIZE.1)),
        _ => DEFAULT_SIZE,
    };
    app.manage(Shared {
        inner: Mutex::new(Inner {
            notes, startup_error, prefs, mode: mode.clone(), expanded,
            animating: false, quitting: false, shown: false, menu_login: None, menu_top: None, menu_slice: None,
        }),
        bounds_generation: AtomicU64::new(0),
        desk_generation: Mutex::new(HashMap::new()),
        fired: Mutex::new(HashSet::new()),
        testing,
    });

    let size = if mode == "mini" { (MINI, MINI) } else { expanded };
    let primary = work_areas(&handle).into_iter().next().unwrap_or(Rect { x: 0.0, y: 0.0, w: 1440.0, h: 900.0 });
    let bounds = fit_bounds(&handle, Rect {
        x: saved["bounds"]["x"].as_f64().unwrap_or(primary.x + primary.w - size.0 - 32.0),
        y: saved["bounds"]["y"].as_f64().unwrap_or(primary.y + 58.0),
        w: size.0, h: size.1,
    });
    let top = always_on_top(&handle);
    let min = if mode == "mini" { (MINI, MINI) } else { MIN_SIZE };
    let win = transparent(WebviewWindowBuilder::new(&handle, "main", WebviewUrl::App("index.html".into())))
        .title("Bruma")
        .decorations(false)
        .shadow(OPAQUE)
        .always_on_top(top)
        .visible_on_all_workspaces(top)
        .resizable(mode == "agenda")
        .maximizable(false)
        .fullscreen(false)
        .accept_first_mouse(true)
        .visible(false)
        .inner_size(bounds.w, bounds.h)
        .min_inner_size(min.0, min.1)
        .position(bounds.x, bounds.y)
        .on_page_load(|_, payload| log(&format!("page {:?} {}", payload.event(), payload.url())))
        .build()?;
    log("window built");
    float_over_fullscreen(&win, top);
    // Safety net: if the page never asks for the notes (a WebView problem), show the
    // window anyway after 6 s instead of leaving the user with nothing on screen.
    {
        let handle = handle.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(6)).await;
            let shown = shared(&handle).inner.lock().unwrap().shown;
            if !shown { log("page did not load notes after 6 s: showing window anyway"); show_window(&handle); }
        });
    }
    sync_desk_later(&handle);
    if !testing { start_reminders(&handle); }

    // On Mac, the top menu bar. On Windows the menus would attach to the post-it
    // window, so the tray is used and shortcuts are handled in the UI.
    if cfg!(target_os = "macos") { app.set_menu(build_menu(&handle)?)?; } else { build_tray(&handle)?; }
    app.on_menu_event(|app, event| on_menu(app, event.id().as_ref()));

    let initial = handle.state::<Shared>().inner.lock().unwrap().notes.as_ref().map(|n| n.value.clone());
    if let Some(state) = initial { update_badge(&handle, &state); }

    if !testing {
        let modifier = if cfg!(target_os = "macos") { Modifiers::SUPER } else { Modifiers::CONTROL };
        if let Err(error) = app.global_shortcut().register(Shortcut::new(Some(modifier | Modifiers::SHIFT), Code::KeyB)) {
            eprintln!("The shortcut to show Bruma is already used by another app: {error}");
        }
    }
    log("setup done");
    Ok(())
}

fn on_window_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    if window.label().starts_with(DESK_PREFIX) {
        match event {
            WindowEvent::Moved(_) => desk_moved(app, window),
            WindowEvent::Destroyed => { shared(app).desk_generation.lock().unwrap().remove(window.label()); }
            _ => {}
        }
        return;
    }
    match event {
        // Closing the window doesn't quit Bruma: it hides and comes back with the shortcut or the Dock.
        WindowEvent::CloseRequested { api, .. } => {
            save_bounds(app);
            let state = shared(app);
            let quitting = state.inner.lock().unwrap().quitting;
            if !quitting && !state.testing { api.prevent_close(); let _ = window.hide(); }
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            let generation = shared(app).bounds_generation.fetch_add(1, Ordering::SeqCst) + 1;
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(200)).await;
                if shared(&app).bounds_generation.load(Ordering::SeqCst) == generation { save_bounds(&app); }
            });
        }
        _ => {}
    }
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app)))
        .plugin(tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _shortcut, event| { if event.state() == ShortcutState::Pressed { toggle_window(app); } })
            .build())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            notes_load, notes_save, notes_export, note_menu, window_mode, window_resize, window_hide, app_login, app_language, app_toggle_top, app_quit,
            desk_point, desk_load, desk_edit
        ])
        .setup(setup)
        .on_window_event(on_window_event)
        .build(tauri::generate_context!())
        .expect("No se ha podido iniciar Bruma");
    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event { show_window(app); }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}
