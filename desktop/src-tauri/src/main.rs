#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::PathBuf;
use tauri::Manager;

fn catalog_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?;
    Ok(base.join("Pake"))
}

fn resolve_catalog_path(dir: &PathBuf, name: &str) -> Result<PathBuf, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err(format!("Unsafe catalog file name: {name}"));
    }
    Ok(dir.join(name))
}

#[tauri::command]
fn catalog_read(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    let dir = catalog_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let full = resolve_catalog_path(&dir, &name)?;
    match fs::read_to_string(&full) {
        Ok(contents) => Ok(Some(contents)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn catalog_write(app: tauri::AppHandle, name: String, contents: String) -> Result<(), String> {
    let dir = catalog_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let full = resolve_catalog_path(&dir, &name)?;
    fs::write(&full, contents).map_err(|error| error.to_string())
}

#[tauri::command]
fn catalog_move(app: tauri::AppHandle, from: String, to: String) -> Result<(), String> {
    let dir = catalog_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let from_path = resolve_catalog_path(&dir, &from)?;
    let to_path = resolve_catalog_path(&dir, &to)?;
    // Remove the destination first so a replace works on Windows too.
    if to_path.exists() {
        let _ = fs::remove_file(&to_path);
    }
    fs::rename(&from_path, &to_path).map_err(|error| error.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            catalog_read,
            catalog_write,
            catalog_move
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|error| {
            eprintln!("Failed to start Pake Actions: {error}");
            std::process::exit(1);
        });
}
