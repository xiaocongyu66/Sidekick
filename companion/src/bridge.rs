//! 引擎线程 ↔ harn agent loop 的桥接。
//!
//! harn 的异步栈跑在专用线程自带的 tokio runtime 上；命令与事件经两条
//! mpsc 通道跨越线程边界——引擎事件任务的 waker 由 nsh 的 Executor 持有，
//! tokio 线程写入事件即可唤醒它回到引擎线程。
//!
//! 设置（模型服务）在引擎线程从存储读出后随命令下发；保存设置时后台
//! 线程用新配置重建 agent 与 provider。

use harn_agent::UserInput;
use harn_cli::app::{Runtime, build_runtime};
use harn_config::{Config, ConfigOverrides};
use harn_core::event::AgentEvent;
use nsh_core::prelude::*;
use tokio::sync::mpsc;

use crate::card::{self, CharacterCard};
use crate::prompt::COMPANION_SYSTEM;
use crate::settings::Settings;
use crate::store;

/// 启动桥接：App 首次渲染时在引擎线程调用。重复调用是幂等的。
///
/// 注意：`try_global::<T>()` 只判断「是否在引擎线程」（内部直接调
/// `global()` 创建），不能用作存在性检查，幂等用原子标记。
static STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub(crate) fn start(settings: Settings) {
    if STARTED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    let (commands_tx, commands_rx) = mpsc::unbounded_channel::<store::ChatCommand>();
    let (events_tx, mut events_rx) = mpsc::unbounded_channel::<store::BridgeEvent>();
    store::set_agent_channel(commands_tx);

    // 引擎线程：后台事件 → 信号。
    spawn(async move {
        while let Some(event) = events_rx.recv().await {
            store::apply(event);
        }
    });

    // 专用线程 + 独立 tokio runtime：harn agent loop（nsh 引擎线程无 tokio 上下文）。
    std::thread::Builder::new()
        .name("harn-agent".into())
        .spawn(move || {
            let runtime = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
                .expect("harn tokio runtime");
            runtime.block_on(async move {
                if let Err(error) = run_agent(settings, commands_rx, events_tx.clone()).await {
                    let _ = events_tx.send(store::BridgeEvent::Error(
                        format!("后台启动失败：{error}").into(),
                    ));
                }
            });
        })
        .expect("harn agent thread");
}

fn config_for(settings: &Settings) -> anyhow::Result<Config> {
    // `Config::resolve` 返回 harn 自身的错误类型，这里并入 anyhow。
    let config = Config::resolve(ConfigOverrides {
        provider: Some(settings.provider.clone()),
        model: non_empty(&settings.model),
        anthropic_api_key: non_empty(&settings.api_key),
        openai_api_key: non_empty(&settings.api_key),
        base_url: non_empty(&settings.base_url),
        system_prompt: Some(COMPANION_SYSTEM.to_owned()),
        auto_approve: true,
        non_interactive: true,
        ..Default::default()
    })?;
    Ok(config)
}

fn non_empty(value: &str) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

async fn run_agent(
    mut settings: Settings,
    mut commands: mpsc::UnboundedReceiver<store::ChatCommand>,
    events: mpsc::UnboundedSender<store::BridgeEvent>,
) -> anyhow::Result<()> {
    // 先解析配置，成功后建立 runtime，再告知 UI 健康态。
    let config = config_for(&settings)?;
    let model = config.model.clone();
    let Runtime {
        mut agent,
        mut abort,
        mut events_rx,
        ..
    } = build_runtime(config).await?;

    let _ = events.send(store::BridgeEvent::Started {
        model: model.into(),
    });

    let mut card: Option<CharacterCard> = None;
    loop {
        tokio::select! {
            maybe_command = commands.recv() => {
                let Some(command) = maybe_command else { break };
                match command {
                    store::ChatCommand::Send(text) => {
                        abort.reset();
                        if let Some(card) = card.as_ref() {
                            agent.set_system_prompt(card::render_system(card, &recent_texts(&agent)));
                        }
                        match agent.send(UserInput::text(String::from(text.as_str()))).await {
                            Ok(_) => {
                                let _ = events.send(store::BridgeEvent::Done);
                            }
                            Err(error) => {
                                let _ = events.send(store::BridgeEvent::Error(
                                    error.to_string().into(),
                                ));
                            }
                        }
                    }
                    store::ChatCommand::LoadCard(bytes) => {
                        match card::parse_bytes(&bytes) {
                            Ok(parsed) => {
                                let name = parsed.name.clone();
                                let first_mes = card::greeting_macros(&parsed, 0);
                                agent.set_system_prompt(card::render_system(&parsed, &recent_texts(&agent)));
                                card = Some(parsed);
                                let _ = events.send(store::BridgeEvent::CardLoaded {
                                    name: name.into(),
                                    first_mes: first_mes.into(),
                                });
                            }
                            Err(error) => {
                                let _ = events.send(store::BridgeEvent::Error(
                                    format!("角色卡解析失败：{error}").into(),
                                ));
                            }
                        }
                    }
                    store::ChatCommand::Reconfigure(next) => {
                        settings = next;
                        match restart(&settings).await {
                            Ok((new_agent, new_abort, new_rx, new_model)) => {
                                agent = new_agent;
                                abort = new_abort;
                                events_rx = new_rx;
                                // 重建后把当前角色卡的提示词接回新 agent。
                                if let Some(card) = card.as_ref() {
                                    agent.set_system_prompt(card::render_system(card, &recent_texts(&agent)));
                                }
                                let _ = events.send(store::BridgeEvent::Started {
                                    model: new_model.into(),
                                });
                            }
                            Err(error) => {
                                let _ = events.send(store::BridgeEvent::Error(
                                    format!("模型服务配置失败：{error}").into(),
                                ));
                            }
                        }
                    }
                }
            }
            maybe_event = events_rx.recv() => {
                let Some(event) = maybe_event else { break };
                if let Some(mapped) = map_event(&event) {
                    let _ = events.send(mapped);
                }
            }
        }
    }
    Ok(())
}

/// 用新设置重建 runtime（旧的随之丢弃，其后台任务在旧 runtime 内结束）。
async fn restart(
    settings: &Settings,
) -> anyhow::Result<(
    harn_agent::Agent,
    harn_core::AbortSignal,
    mpsc::UnboundedReceiver<AgentEvent>,
    String,
)> {
    let config = config_for(settings)?;
    let model = config.model.clone();
    let Runtime {
        agent,
        abort,
        events_rx,
        ..
    } = build_runtime(config).await?;
    Ok((agent, abort, events_rx, model))
}

/// agent 近期消息文本（决策卡命中扫描窗口）。
fn recent_texts(agent: &harn_agent::Agent) -> Vec<String> {
    agent
        .messages()
        .iter()
        .rev()
        .take(8)
        .rev()
        .filter_map(|message| {
            message
                .content
                .iter()
                .filter_map(|block| block.as_text().map(str::to_owned))
                .next()
        })
        .collect()
}

/// AgentEvent → UI 事件：陪伴场景只关心文本流、状态与错误。
fn map_event(event: &AgentEvent) -> Option<store::BridgeEvent> {
    match event {
        AgentEvent::TextDelta { text, .. } => Some(store::BridgeEvent::Delta(text.clone().into())),
        AgentEvent::Error { message, .. } => {
            Some(store::BridgeEvent::Error(message.clone().into()))
        }
        AgentEvent::Status { text, .. } => Some(store::BridgeEvent::Info(text.clone().into())),
        AgentEvent::PermissionDenied { name, reason, .. } => {
            Some(store::BridgeEvent::Info(format!("{name}: {reason}").into()))
        }
        _ => None,
    }
}
