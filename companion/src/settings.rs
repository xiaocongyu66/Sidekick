//! 本地设置：模型服务（provider / 模型 / API Key / Base URL），持久化在
//! nsh 的 app 存储里。后台线程启动时读它；保存后重启 agent 线程生效。
//!
//! API Key 放在 app 私有存储（Android 为应用沙盒），不上传任何地方。

use nsh_core::storage::Storage;

const KEY_PROVIDER: &str = "companion.provider";
const KEY_MODEL: &str = "companion.model";
const KEY_API_KEY: &str = "companion.api_key";
const KEY_BASE_URL: &str = "companion.base_url";

/// 已保存的有值项占位：存储里空串 = 未设置。
#[derive(Clone, Default, PartialEq)]
pub(crate) struct Settings {
    pub(crate) provider: String,
    pub(crate) model: String,
    pub(crate) api_key: String,
    pub(crate) base_url: String,
}

impl Settings {
    /// 从存储读（引擎线程调用；storage 调用是同步的）。未配置时 provider
    /// 为空：交给 harn 自动探测（无 key 即用 mock，方便本机/CI 跑通）。
    pub(crate) fn load() -> Settings {
        let get = |key: &str| Storage::get_item(key).unwrap_or_default();
        Settings {
            provider: get(KEY_PROVIDER),
            model: get(KEY_MODEL),
            api_key: get(KEY_API_KEY),
            base_url: get(KEY_BASE_URL),
        }
    }

    /// 写回存储（引擎线程调用）。
    pub(crate) fn save(&self) {
        let _ = Storage::set_item(KEY_PROVIDER, &self.provider);
        let _ = Storage::set_item(KEY_MODEL, &self.model);
        let _ = Storage::set_item(KEY_API_KEY, &self.api_key);
        let _ = Storage::set_item(KEY_BASE_URL, &self.base_url);
    }

    /// 是否已填 API Key（Anthropic/OpenAI 需要）。
    pub(crate) fn has_key(&self) -> bool {
        !self.api_key.trim().is_empty()
    }

    /// 用户选了具体 provider（而非「自动」）。
    pub(crate) fn provider_choice(&self) -> Option<String> {
        let provider = self.provider.trim();
        (!provider.is_empty()).then(|| provider.to_owned())
    }
}
