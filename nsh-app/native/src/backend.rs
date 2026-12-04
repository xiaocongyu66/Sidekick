use nsh_core::prelude::*;

#[cfg(target_os = "android")]
#[path = "android.rs"]
mod android;

#[cfg(target_os = "android")]
pub use android::Backend;

#[cfg(not(target_os = "android"))]
#[module]
pub struct Backend;

#[cfg(not(target_os = "android"))]
#[module]
impl Backend {
    pub async fn start(_api_key: String, _model: String) -> Result<(), String> {
        Err("Sidekick 内置 DSH 仅在 Android 上运行".to_owned())
    }

    pub async fn request(_method: String, _params: String) -> Result<String, String> {
        Err("Sidekick 内置 DSH 仅在 Android 上运行".to_owned())
    }

    pub async fn on_notification(#[args(json)] _listener: Callback<String>) {}

    pub async fn stop() -> Result<(), String> {
        Ok(())
    }
}
