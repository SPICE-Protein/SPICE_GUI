//! Native file export: open a save dialog and write the payload (mmCIF / PNG).
//! The frontend generates the content; this command handles dialog + disk I/O.

use serde::Serialize;
use tauri_plugin_dialog::{DialogExt, FilePath};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SaveOut {
    pub saved: bool,
    pub path: Option<String>,
}

#[tauri::command]
pub async fn save_export(
    app: tauri::AppHandle,
    default_name: String,
    data_b64: String,
) -> Result<SaveOut, String> {
    let ext = std::path::Path::new(&default_name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("");

    let mut dialog = app.dialog().file();
    if !ext.is_empty() {
        dialog = dialog.add_filter("Selected Format", &[ext]);
    }

    let picked = dialog
        .add_filter("SPICE Formats", &["spiceg", "spicep", "spiceproj", "spicefig", "mmcif", "cif", "svg", "png", "tif", "tiff", "pdf", "pptx", "json", "md", "txt"])
        .set_file_name(&default_name)
        .blocking_save_file();

    let Some(fp) = picked else {
        // user cancelled the dialog
        return Ok(SaveOut {
            saved: false,
            path: None,
        });
    };
    let path = match fp {
        FilePath::Path(p) => p,
        FilePath::Url(u) => return Err(format!("unsupported path: {u}")),
    };

    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&data_b64)
        .map_err(|e| format!("base64: {e}"))?;

    std::fs::write(&path, bytes).map_err(|e| format!("write {}: {e}", path.display()))?;
    Ok(SaveOut {
        saved: true,
        path: Some(path.display().to_string()),
    })
}

#[tauri::command]
pub async fn save_file_direct(
    path: String,
    data_b64: String,
) -> Result<bool, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&data_b64)
        .map_err(|e| format!("base64: {e}"))?;

    std::fs::write(&path, bytes).map_err(|e| format!("write {path}: {e}"))?;
    Ok(true)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipEntry {
    pub name: String,
    pub data_b64: String,
}

/// Write several generated files behind one save dialog as a ZIP archive.
/// Used by batch chart export, where one dialog per chart would be noise.
#[tauri::command]
pub async fn save_export_zip(
    app: tauri::AppHandle,
    default_name: String,
    entries: Vec<ZipEntry>,
) -> Result<SaveOut, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter("ZIP", &["zip"])
        .set_file_name(&default_name)
        .blocking_save_file();

    let Some(fp) = picked else {
        return Ok(SaveOut {
            saved: false,
            path: None,
        });
    };
    let path = match fp {
        FilePath::Path(p) => p,
        FilePath::Url(u) => return Err(format!("unsupported path: {u}")),
    };

    use base64::Engine;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    let file = std::fs::File::create(&path).map_err(|e| format!("create {}: {e}", path.display()))?;
    let mut zip = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for entry in entries {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(&entry.data_b64)
            .map_err(|e| format!("base64 {}: {e}", entry.name))?;
        zip.start_file(entry.name, options)
            .map_err(|e| format!("zip entry: {e}"))?;
        zip.write_all(&bytes)
            .map_err(|e| format!("zip write: {e}"))?;
    }
    zip.finish().map_err(|e| format!("zip finish: {e}"))?;

    Ok(SaveOut {
        saved: true,
        path: Some(path.display().to_string()),
    })
}
