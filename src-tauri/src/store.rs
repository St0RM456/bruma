//! Local JSON storage. Same as the previous (Electron) version:
//! write to a temporary file + rename, keep the previous state in `.bak`
//! and recover from that copy if the main file is damaged.
//! An unreadable file is never deleted or replaced with an empty notebook.

use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const CATEGORY_IDS: [&str; 4] = ["important", "todo", "daily", "study"];
// Colors by importance, from low to high: green, yellow, orange and red.
pub const COLOR_IDS: [&str; 4] = ["green", "yellow", "orange", "red"];
// Colors from older versions: converted on load (blue → green, pink → red).
fn legacy_color(color: &str) -> Option<&'static str> {
    match color { "blue" => Some("green"), "pink" => Some("red"), _ => None }
}
const MAX_TEXT: usize = 10_000;
const MAX_NOTES: usize = 5_000;

pub type Validator = fn(&Value) -> Result<Value, String>;

pub struct JsonStore {
    file: PathBuf,
    validate: Validator,
    pub value: Value,
    pub warning: Option<String>,
    recovered: bool,
}

fn with_suffix(file: &Path, suffix: &str) -> PathBuf {
    let mut name = file.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

fn read_json(file: &Path, validate: Validator) -> Result<Value, String> {
    let text = fs::read_to_string(file).map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    validate(&value)
}

fn write_private(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut handle = options.open(file)?;
    handle.write_all(bytes)?;
    handle.sync_all()
}

impl JsonStore {
    pub fn open(file: PathBuf, defaults: Value, validate: Validator) -> Result<Self, String> {
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let backup = with_suffix(&file, ".bak");
        let exists = file.exists();
        if !exists && !backup.exists() {
            return Ok(Self { file, validate, value: defaults, warning: None, recovered: false });
        }
        match read_json(&file, validate) {
            Ok(value) => Ok(Self { file, validate, value, warning: None, recovered: false }),
            Err(original) => {
                let value = read_json(&backup, validate).map_err(|_| {
                    format!("No se puede leer {}. Se conserva sin modificar. {}", file.display(), original)
                })?;
                if exists {
                    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
                    let _ = fs::copy(&file, with_suffix(&file, &format!(".corrupt-{stamp}")));
                }
                Ok(Self {
                    file,
                    validate,
                    value,
                    warning: Some("Se ha recuperado la última copia de tus notas.".into()),
                    recovered: true,
                })
            }
        }
    }

    pub fn write(&mut self, value: &Value) -> Result<(), String> {
        let next = (self.validate)(value)?;
        let content = serde_json::to_string_pretty(&next).map_err(|e| e.to_string())?;
        let temporary = with_suffix(&self.file, ".tmp");
        write_private(&temporary, content.as_bytes()).map_err(|e| e.to_string())?;
        // After a recovery, the main file may still be damaged.
        if self.file.exists() && !self.recovered {
            let previous = fs::read(&self.file).map_err(|e| e.to_string())?;
            let backup_tmp = with_suffix(&self.file, ".bak.tmp");
            write_private(&backup_tmp, &previous).map_err(|e| e.to_string())?;
            fs::rename(&backup_tmp, with_suffix(&self.file, ".bak")).map_err(|e| e.to_string())?;
        }
        fs::rename(&temporary, &self.file).map_err(|e| e.to_string())?;
        self.value = next;
        self.recovered = false;
        Ok(())
    }
}

pub fn initial_state() -> Value {
    json!({
        "version": 1,
        "activeCategory": "important",
        "notes": [],
        "drafts": { "important": "", "todo": "", "daily": "", "study": "" }
    })
}

// Length is measured like JavaScript does (UTF-16 units) so the limit matches.
fn text_ok(value: &Value) -> bool {
    value.as_str().is_some_and(|s| s.encode_utf16().count() <= MAX_TEXT)
}

fn date_ok(value: &Value) -> bool {
    value.as_str().is_some_and(|s| {
        let b = s.as_bytes();
        (10..=40).contains(&s.len()) && b[..4].iter().all(u8::is_ascii_digit) && b[4] == b'-'
    })
}

// Position on the board (optional): x is the fraction of the free width (0–1), y the pixels
// from the top, z the stacking order. Older notes don't have it and are placed automatically.
fn position_ok(note: &serde_json::Map<String, Value>) -> bool {
    let num = |key: &str, max: f64| note.get(key).is_none_or(|v| v.as_f64().is_some_and(|n| n.is_finite() && (0.0..=max).contains(&n)));
    num("x", 1.0) && num("y", 1_000_000.0) && num("z", 1e15) && desk_ok(note.get("desk")) && remind_ok(note.get("remindAt"))
        && note.get("pinned").is_none_or(|v| v.is_null() || v.is_boolean())
}

// Reminder (optional): milliseconds since 1970, or null if there is none.
fn remind_ok(value: Option<&Value>) -> bool {
    value.is_none_or(|v| v.is_null() || v.as_f64().is_some_and(|n| n.is_finite() && n > 0.0 && n < 1e14))
}

// Screen position of a post-it put on the desktop (optional; null = it's in the notebook).
fn desk_ok(desk: Option<&Value>) -> bool {
    let Some(desk) = desk else { return true };
    if desk.is_null() { return true; }
    let coord = |key: &str| desk.get(key).and_then(Value::as_f64).is_some_and(|n| n.is_finite() && n.abs() <= 100_000.0);
    desk.as_object().is_some_and(|o| o.len() == 2) && coord("x") && coord("y")
}

pub fn validate_state(state: &Value) -> Result<Value, String> {
    let mut state = state.clone();
    if let Some(notes) = state.get_mut("notes").and_then(Value::as_array_mut) {
        for note in notes.iter_mut() {
            let new = note.get("color").and_then(Value::as_str).and_then(legacy_color);
            if let Some(new) = new { note["color"] = json!(new); }
        }
    }
    let state = &state;
    let invalid = || "El archivo de notas no tiene un formato válido.".to_string();
    let object = state.as_object().ok_or_else(invalid)?;
    let category_ok = |v: Option<&Value>| v.and_then(Value::as_str).is_some_and(|c| CATEGORY_IDS.contains(&c));
    if object.get("version").and_then(Value::as_i64) != Some(1) || !category_ok(object.get("activeCategory")) {
        return Err(invalid());
    }
    let notes = object.get("notes").and_then(Value::as_array).ok_or_else(invalid)?;
    let drafts = object.get("drafts").and_then(Value::as_object).ok_or_else(invalid)?;
    if notes.len() > MAX_NOTES || !CATEGORY_IDS.iter().all(|id| drafts.get(*id).is_some_and(text_ok)) {
        return Err(invalid());
    }
    let mut ids = HashSet::new();
    for note in notes {
        let bad = || "Hay una nota con un formato no válido.".to_string();
        let note = note.as_object().ok_or_else(bad)?;
        let id = note.get("id").and_then(Value::as_str).unwrap_or("");
        let color_ok = note.get("color").and_then(Value::as_str).is_some_and(|c| COLOR_IDS.contains(&c));
        if id.is_empty() || id.len() > 80 || !ids.insert(id.to_string())
            || !category_ok(note.get("category")) || !color_ok
            || !note.get("text").is_some_and(text_ok)
            || !note.get("completed").is_some_and(Value::is_boolean)
            || !note.get("createdAt").is_some_and(date_ok) || !note.get("updatedAt").is_some_and(date_ok)
            || !position_ok(note)
        {
            return Err(bad());
        }
    }
    Ok(state.clone())
}

pub fn validate_object(value: &Value) -> Result<Value, String> {
    if value.is_object() { Ok(value.clone()) } else { Err("Preferencias no válidas.".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_board_position() {
        let note = |extra: Value| {
            let mut n = json!({ "id": "a", "category": "todo", "color": "yellow", "text": "x", "completed": false,
                "createdAt": "2026-12-11T10:00:00.000Z", "updatedAt": "2026-12-11T10:00:00.000Z" });
            n.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            json!({ "version": 1, "activeCategory": "todo", "notes": [n], "drafts": { "important": "", "todo": "", "daily": "", "study": "" } })
        };
        assert!(validate_state(&note(json!({}))).is_ok());
        assert!(validate_state(&note(json!({ "x": 0.5, "y": 120.0, "z": 3 }))).is_ok());
        assert!(validate_state(&note(json!({ "x": 1.5 }))).is_err());
        assert!(validate_state(&note(json!({ "y": -4 }))).is_err());
        assert!(validate_state(&note(json!({ "x": "izquierda" }))).is_err());
        assert!(validate_state(&note(json!({ "desk": { "x": -1200.0, "y": 80.0 } }))).is_ok());
        assert!(validate_state(&note(json!({ "desk": null }))).is_ok());
        assert!(validate_state(&note(json!({ "desk": { "x": 10.0 } }))).is_err());
        assert!(validate_state(&note(json!({ "desk": "arriba" }))).is_err());
        assert!(validate_state(&note(json!({ "remindAt": 1_800_000_000_000_i64 }))).is_ok());
        assert!(validate_state(&note(json!({ "remindAt": null }))).is_ok());
        assert!(validate_state(&note(json!({ "remindAt": "mañana" }))).is_err());
        assert!(validate_state(&note(json!({ "remindAt": -5 }))).is_err());
        // Pinned (iPhone): optional, yes/no.
        assert!(validate_state(&note(json!({ "pinned": true }))).is_ok());
        assert!(validate_state(&note(json!({ "pinned": null }))).is_ok());
        assert!(validate_state(&note(json!({ "pinned": "sí" }))).is_err());
        let old = validate_state(&note(json!({ "color": "blue" }))).unwrap();
        assert_eq!(old["notes"][0]["color"], "green");
        let old = validate_state(&note(json!({ "color": "pink" }))).unwrap();
        assert_eq!(old["notes"][0]["color"], "red");
        assert!(validate_state(&note(json!({ "color": "orange" }))).is_ok());
        assert!(validate_state(&note(json!({ "color": "morado" }))).is_err());
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bruma-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn note(id: &str) -> Value {
        json!({ "id": id, "text": "Hola", "category": "todo", "color": "red", "completed": false,
                "createdAt": "2026-12-10T10:00:00.000Z", "updatedAt": "2026-12-10T10:00:00.000Z" })
    }

    #[test]
    fn creates_initial_state_and_saves_with_backup() {
        let dir = temp_dir("guardar");
        let file = dir.join("notes.json");
        let mut store = JsonStore::open(file.clone(), initial_state(), validate_state).unwrap();
        assert_eq!(store.value, initial_state());
        let mut next = initial_state();
        next["notes"] = json!([note("a")]);
        store.write(&next).unwrap();
        let mut again = next.clone();
        again["notes"] = json!([note("a"), note("b")]);
        store.write(&again).unwrap();
        let saved: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        let backup: Value = serde_json::from_str(&fs::read_to_string(dir.join("notes.json.bak")).unwrap()).unwrap();
        assert_eq!(saved["notes"].as_array().unwrap().len(), 2);
        assert_eq!(backup["notes"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn recovers_backup_when_file_is_damaged() {
        let dir = temp_dir("recuperar");
        let file = dir.join("notes.json");
        let mut good = initial_state();
        good["notes"] = json!([note("a")]);
        fs::write(dir.join("notes.json.bak"), serde_json::to_string(&good).unwrap()).unwrap();
        fs::write(&file, "{ roto").unwrap();
        let store = JsonStore::open(file, initial_state(), validate_state).unwrap();
        assert_eq!(store.value, good);
        assert!(store.warning.is_some());
        assert!(fs::read_dir(&dir).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().contains(".corrupt-")));
    }

    #[test]
    fn never_replaces_unreadable_file_without_backup() {
        let dir = temp_dir("ilegible");
        let file = dir.join("notes.json");
        fs::write(&file, "{ roto").unwrap();
        assert!(JsonStore::open(file.clone(), initial_state(), validate_state).is_err());
        assert_eq!(fs::read_to_string(file).unwrap(), "{ roto");
    }

    // Checks a real file from the previous version: BRUMA_CHECK_FILE=path cargo test
    #[test]
    fn accepts_notes_from_previous_version() {
        let Ok(path) = std::env::var("BRUMA_CHECK_FILE") else { return };
        let store = JsonStore::open(PathBuf::from(path), initial_state(), validate_state).expect("debe leerse");
        assert!(store.warning.is_none());
        println!("notas leídas: {}", store.value["notes"].as_array().unwrap().len());
    }

    #[test]
    fn rejects_invalid_notes() {
        let mut state = initial_state();
        state["notes"] = json!([note("a"), note("a")]);
        assert!(validate_state(&state).is_err());
        state["notes"] = json!([{ "id": "x" }]);
        assert!(validate_state(&state).is_err());
        state["notes"] = json!([note("a")]);
        state["notes"][0]["color"] = json!("morado");
        assert!(validate_state(&state).is_err());
        state["notes"][0]["color"] = json!("green");
        state["notes"][0]["text"] = json!("x".repeat(10_001));
        assert!(validate_state(&state).is_err());
    }
}
