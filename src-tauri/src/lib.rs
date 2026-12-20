// SPICE GUI — Tauri backend.
// Wraps the Rust `spice_engine` MD core + the ONNX pre-train model (`ort`).

mod onnx;
mod ort_env;
mod files;
mod gel;
mod gelgenie;
mod spice;
mod cloning;
mod biosec;
mod spd;
mod net;
mod ai;
mod mcp;
pub mod datastats;
pub mod contingency;

use spice::AppState;

/// Document paths opened before the webview was ready to listen. The frontend
/// drains this once, so a double-clicked `.spicedata` is not lost at launch.
#[derive(Default)]
pub struct PendingDocuments(pub std::sync::Mutex<Vec<String>>);

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::new())
        .manage(biosec::BiosecState::default())
        .manage(PendingDocuments::default())
        .invoke_handler(tauri::generate_handler![
            greet,
            // Data Studio statistics (ndarray-stats + statrs)
            datastats::data_analyze,
            contingency::data_contingency,
            // file export (mmCIF / PNG)
            files::save_export,
            files::save_export_zip,
            files::save_file_direct,
            files::open_data_file,
            files::read_file_bytes,
            files::take_pending_documents,
            // gel detection: native binarization
            gel::binarize_gel,
            // GelGenie band segmentation (downloaded ONNX model)
            gelgenie::gelgenie_status,
            gelgenie::gelgenie_download_model,
            gelgenie::gelgenie_segment,
            // SPD (d-api.spicebio.top) HTTP bridge + checkpoint hashing
            spd::spd_request,
            spd::spd_put_bytes,
            spd::model_sha256,
            // external service transport (sequence databases, document server)
            net::http_request,
            net::http_request_binary,
            // AI provider transport (CORS-free fallback)
            ai::ai_chat_native,
            ai::ai_get_native,
            // MCP (stdio) tool discovery and invocation
            mcp::mcp_list_tools,
            mcp::mcp_call_tool,
            // ONNX fold (pre-train model)
            spice::infer_fold,
            spice::model_status,
            spice::model_candidates,
            spice::download_model,
            spice::set_model_path,
            // SPICE engine
            spice::engine_build,
            spice::engine_command,
            spice::engine_command_complete,
            spice::engine_build_mutant,
            spice::engine_add_distance_restraint,
            spice::engine_step,
            spice::engine_metrics,
            spice::engine_set_temperature,
            spice::engine_reset,
            spice::engine_validate,
            spice::engine_mutate,
            spice::engine_stability_scan,
            spice::engine_cancel_scan,
            spice::engine_get_pockets,
            spice::engine_get_pocket_features,
            spice::engine_get_pocket_delta,
            spice::engine_analyze_pocket_trajectory,
            // PDB fetch from RCSB
            spice::fetch_pdb_structure,
            // State-of-the-Art Molecular Cloning and Biophysical Calculations (SnapGene Parity)
            cloning::calculate_primer_tm,
            cloning::simulate_cloning_ligation,
            cloning::sync_rebase_db,
            cloning::sync_unevec_db,
            // Risk databases (NCBI AMRFinderPlus + IBBIS Commec) and screening
            biosec::biosec_load,
            biosec::biosec_sync_amr,
            biosec::biosec_install_commec,
            biosec::biosec_screen,
            cloning::fetch_kazusa_codon_table,
           cloning::import_from_ensembl,
           cloning::import_from_ncbi,
           cloning::run_native_msa,
           cloning::export_collection_zip,
           cloning::import_collection_zip,
           cloning::run_local_blast,
           cloning::calculate_dot_plot_rust,
           cloning::run_local_alignment,
           cloning::annotate_features_sw,
           cloning::analyze_fastq_quality_rust,
           cloning::find_orfs_rust,
           cloning::find_rna_structures_rust,
           cloning::pareto_codesign_evaluate,
           cloning::solve_phase_bifurcation,
           cloning::simulate_goldengate_assembly,
       ]);

    // Embedded WebDriver server for E2E tests. The `webdriver` Cargo feature
    // is enabled only by the E2E build script; this plugin exposes automation
    // endpoints over localhost and must never ship in a release bundle.
    #[cfg(feature = "webdriver")]
    let builder = builder
        .plugin(tauri_plugin_wdio::init())
        .plugin(tauri_plugin_wdio_webdriver::init());

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building tauri application");
    app.run(|handle, event| {
        // macOS delivers documents opened from Finder as a RunEvent; forward
        // the paths so Data Studio can load a .spicedata the user double-clicked.
        // `Opened` does not exist on the Windows and Linux event loops, so the
        // arm is compiled only where the runtime can emit it.
        #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
        if let tauri::RunEvent::Opened { urls } = event {
            use tauri::{Emitter, Manager};
            let paths: Vec<String> = urls
                .into_iter()
                .filter_map(|url| url.to_file_path().ok())
                .map(|path| path.display().to_string())
                .collect();
            if !paths.is_empty() {
                if let Some(pending) = handle.try_state::<PendingDocuments>() {
                    let mut queue = pending
                        .0
                        .lock()
                        .unwrap_or_else(|poison| poison.into_inner());
                    queue.extend(paths.iter().cloned());
                }
                let _ = handle.emit("document-open", paths);
            }
        }

        #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "android")))]
        let _ = (handle, event);
    });
}
