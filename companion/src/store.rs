//! 聊天状态：消息流、草稿、运行态，与后台 agent 的命令通道。
//!
//! 全局状态为每个 surface 独立一份（`global::<ChatState>()`）。
//! UI 绑定经内部信号订阅（`messages()`/`draft()`/`busy()`）；
//! `to_agent` 是跨线程通道，把命令送到 harn 的 tokio 任务，
//! 事件经 `apply` 回到引擎线程写信号。

use nsh_core::element::SharedString;
use nsh_core::prelude::*;

/// 一条消息的角色。
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Role {
    User,
    Assistant,
    Info,
}

/// 一条聊天气泡。
#[derive(Clone, PartialEq)]
pub(crate) struct Message {
    pub(crate) role: Role,
    pub(crate) text: SharedString,
}

/// UI → 后台 agent 的命令。
pub(crate) enum ChatCommand {
    Send(SharedString),
    /// 导入角色卡原始字节（PNG 或 JSON）。
    LoadCard(Vec<u8>),
    /// 模型服务设置变更：后台按新配置重建 agent。
    Reconfigure(crate::settings::Settings),
}

/// 后台 → UI 的事件。
#[derive(Clone, PartialEq)]
pub(crate) enum BridgeEvent {
    Started {
        model: SharedString,
    },
    Delta(SharedString),
    Info(SharedString),
    Error(SharedString),
    Done,
    /// 角色卡导入完成：清空旧对话，开场白入流。
    CardLoaded {
        name: SharedString,
        first_mes: SharedString,
    },
}

#[derive(Clone)]
struct ChatState {
    messages: Signal<Vec<Message>>,
    draft: Signal<SharedString>,
    busy: Signal<bool>,
    character_name: Signal<Option<SharedString>>,
    /// 左侧抽屉是否打开。
    drawer: Signal<bool>,
    /// 设置面板是否打开。
    settings_open: Signal<bool>,
    /// 已保存的模型服务设置（引擎线程副本）。
    settings: Signal<crate::settings::Settings>,
    to_agent: Option<tokio::sync::mpsc::UnboundedSender<ChatCommand>>,
}

impl Default for ChatState {
    fn default() -> Self {
        Self {
            messages: signal(vec![Message {
                role: Role::Assistant,
                text: "我在呢。今天想聊点什么？".into(),
            }]),
            draft: signal(SharedString::default()),
            busy: signal(false),
            character_name: signal(None),
            drawer: signal(false),
            settings_open: signal(false),
            settings: signal(crate::settings::Settings::load()),
            to_agent: None,
        }
    }
}

fn state() -> Signal<ChatState> {
    global::<ChatState>()
}

/// 启动时读取的设置（供 bridge 建 agent）。
pub(crate) fn initial_settings() -> crate::settings::Settings {
    settings_state().get()
}

fn settings_state() -> Signal<crate::settings::Settings> {
    state().with_untracked(|state| state.settings)
}

fn drawer() -> Signal<bool> {
    state().with_untracked(|state| state.drawer)
}

fn settings_flag() -> Signal<bool> {
    state().with_untracked(|state| state.settings_open)
}

/// 绑定：抽屉开合。
pub(crate) fn drawer_open() -> bool {
    drawer().get()
}

pub(crate) fn set_drawer(open: bool) {
    drawer().set(open);
}

/// 绑定：设置面板开合。
pub(crate) fn settings_open() -> bool {
    settings_flag().get()
}

pub(crate) fn set_settings_open(open: bool) {
    settings_flag().set(open);
}

/// 绑定：已保存的设置。
pub(crate) fn current_settings() -> crate::settings::Settings {
    settings_state().get()
}

/// 往对话里加一条系统提示（UI 侧发起，不经后台）。
pub(crate) fn push_info(text: SharedString) {
    messages().update(|messages| {
        messages.push(Message {
            role: Role::Info,
            text,
        })
    });
}

/// 保存设置：写存储，并让后台按新配置重建 agent。
pub(crate) fn save_settings(next: crate::settings::Settings) {
    next.save();
    settings_state().set(next.clone());
    state().with(|state| {
        if let Some(sender) = state.to_agent.clone().as_ref() {
            let _ = sender.send(ChatCommand::Reconfigure(next.clone()));
        }
    });
}

fn messages() -> Signal<Vec<Message>> {
    state().with_untracked(|state| state.messages)
}

fn draft() -> Signal<SharedString> {
    state().with_untracked(|state| state.draft)
}

fn busy() -> Signal<bool> {
    state().with_untracked(|state| state.busy)
}

fn character_state() -> Signal<Option<SharedString>> {
    state().with_untracked(|state| state.character_name)
}

/// 注入后台通道（bridge 在引擎线程建好后调用）。
pub(crate) fn set_agent_channel(sender: tokio::sync::mpsc::UnboundedSender<ChatCommand>) {
    state().update(|state| {
        state.to_agent = Some(sender);
    });
}

/// 绑定：消息条数（virtual_list 计数）。
pub(crate) fn message_count() -> usize {
    messages().with(|messages| messages.len())
}

/// 绑定：消息稳定键。
pub(crate) fn message_ids() -> Vec<usize> {
    messages().with(|messages| (0..messages.len()).collect())
}

/// 绑定：一条消息。
pub(crate) fn message_at(index: usize) -> Option<Message> {
    messages().with(|messages| messages.get(index).cloned())
}

/// 绑定：草稿。
pub(crate) fn draft_text() -> SharedString {
    draft().get()
}

/// 设置草稿（输入框回调）。
pub(crate) fn set_draft(text: SharedString) {
    draft().set(text);
}

/// 绑定：是否正在等待回复。
pub(crate) fn is_busy() -> bool {
    busy().get()
}

/// 绑定：当前角色名（未导入卡片为 None）。
pub(crate) fn character_name() -> Option<SharedString> {
    character_state().get()
}

/// 导入角色卡字节：发给后台解析并热重载。
pub(crate) fn load_card(bytes: Vec<u8>) {
    state().with_untracked(|state| {
        if let Some(sender) = state.to_agent.clone().as_ref() {
            let _ = sender.send(ChatCommand::LoadCard(bytes));
        }
    });
    busy().set(true);
}

/// 提交草稿：本地先入流，再送后台。
pub(crate) fn submit() {
    let text = draft().get_untracked();
    if text.trim().is_empty() {
        return;
    }
    draft().set(SharedString::default());
    messages().update(|messages| {
        messages.push(Message {
            role: Role::User,
            text: text.clone(),
        })
    });
    busy().set(true);
    state().with_untracked(|state| {
        if let Some(sender) = state.to_agent.clone().as_ref() {
            let _ = sender.send(ChatCommand::Send(text));
        }
    });
}

/// 应用一条后台事件（在引擎线程调用，写信号安全）。
pub(crate) fn apply(event: BridgeEvent) {
    match event {
        BridgeEvent::Started { model } => {
            messages().update(|messages| {
                messages.push(Message {
                    role: Role::Info,
                    text: format!("后台就绪 · 模型 {model}").into(),
                })
            });
        }
        BridgeEvent::Delta(delta) => {
            messages().update(|messages| {
                let starts_new = messages
                    .last()
                    .is_none_or(|last| !matches!(last.role, Role::Assistant));
                if starts_new {
                    messages.push(Message {
                        role: Role::Assistant,
                        text: delta,
                    });
                } else if let Some(last) = messages.last_mut() {
                    let mut combined = String::from(last.text.as_str());
                    combined.push_str(&delta);
                    last.text = combined.into();
                }
            });
        }
        BridgeEvent::Info(text) => {
            messages().update(|messages| {
                messages.push(Message {
                    role: Role::Info,
                    text,
                })
            });
        }
        BridgeEvent::Error(text) => {
            messages().update(|messages| {
                messages.push(Message {
                    role: Role::Info,
                    text: format!("⚠ {text}").into(),
                })
            });
        }
        BridgeEvent::Done => {
            busy().set(false);
        }
        BridgeEvent::CardLoaded { name, first_mes } => {
            character_state().set(Some(name));
            messages().update(|messages| {
                messages.clear();
                if !first_mes.as_str().trim().is_empty() {
                    messages.push(Message {
                        role: Role::Assistant,
                        text: first_mes,
                    });
                }
            });
            busy().set(false);
        }
    }
}
