// The one ONNX Runtime environment shared by every inference session.
//
// `ort` 2.0.0-rc.15 refuses a second environment in the same process, so the
// callers (gel segmentation, protein inference) take it from here instead of
// each building their own.
use std::sync::OnceLock;

static ENVIRONMENT: OnceLock<Result<ort::environment::Environment, String>> = OnceLock::new();

pub fn environment() -> Result<&'static ort::environment::Environment, String> {
    ENVIRONMENT
        .get_or_init(|| {
            ort::init()
                .with_name("spice-gui")
                .with_telemetry(false)
                .build()
                .map_err(|error| format!("ort environment: {error}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}