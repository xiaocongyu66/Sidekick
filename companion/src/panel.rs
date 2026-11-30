//! 模型服务设置面板（从抽屉进入）：provider / 模型 / API Key / Base URL。
//! 草稿存本模块的全局信号，保存时写回存储并触发后台重建。

use nsh_base::{button, input, sheet, theme};
use nsh_core::element::SharedString;
use nsh_core::prelude::*;

use crate::settings::Settings;
use crate::store;

const PROVIDERS: [(&str, &str); 3] = [
    ("", "自动"),
    ("anthropic", "Anthropic"),
    ("openai", "OpenAI"),
];

#[derive(Clone)]
struct Draft {
    provider: Signal<SharedString>,
    model: Signal<SharedString>,
    api_key: Signal<SharedString>,
    base_url: Signal<SharedString>,
    saved: Signal<bool>,
}

impl Default for Draft {
    fn default() -> Self {
        let current = store::current_settings();
        Self {
            provider: signal(SharedString::from(current.provider.clone())),
            model: signal(SharedString::from(current.model.clone())),
            api_key: signal(SharedString::from(current.api_key.clone())),
            base_url: signal(SharedString::from(current.base_url.clone())),
            saved: signal(false),
        }
    }
}

fn draft() -> Signal<Draft> {
    global::<Draft>()
}

fn open_with(current: &Settings) {
    let d = draft();
    d.update(|d| {
        d.provider.set(SharedString::from(current.provider.clone()));
        d.model.set(SharedString::from(current.model.clone()));
        d.api_key.set(SharedString::from(current.api_key.clone()));
        d.base_url.set(SharedString::from(current.base_url.clone()));
        d.saved.set(false);
    });
}

fn current_draft() -> Settings {
    let d = draft();
    d.with(|d| Settings {
        provider: d.provider.get_untracked().as_str().to_owned(),
        model: d.model.get_untracked().as_str().to_owned(),
        api_key: d.api_key.get_untracked().as_str().to_owned(),
        base_url: d.base_url.get_untracked().as_str().to_owned(),
    })
}

/// 设置面板：一个从底部上滑的 sheet。
pub(crate) fn settings_panel() -> impl IntoElement {
    sheet()
        .open(move || Some(store::settings_open()))
        .on_open_change(move |_: &nsh_base::SheetEvent| store::set_settings_open(false))
        .child(body())
}

fn body() -> impl IntoElement {
    let d = draft();
    let (provider, model, api_key, base_url, saved) =
        d.with(|d| (d.provider, d.model, d.api_key, d.base_url, d.saved));
    view()
        .flex_col()
        .p_4()
        .gap_4()
        .pb_safe_area_plus(px(20.0))
        .child(
            view()
                .flex_col()
                .gap_1()
                .child(
                    text("模型服务")
                        .text_size(px(18.0))
                        .font_weight(FontWeight::BOLD)
                        .text_color(move || theme().foreground),
                )
                .child(
                    text("配置对话所用的大模型；保存后自动重连。")
                        .text_size(px(12.5))
                        .text_color(move || theme().muted_foreground),
                ),
        )
        .child(provider_row(provider))
        .child(field("模型", "claude-sonnet-4-6 / gpt-4.1", model, false))
        .child(field("API Key", "sk-…", api_key, true))
        .child(field(
            "Base URL",
            "https://api.anthropic.com",
            base_url,
            false,
        ))
        .child(
            text(move || {
                if saved.get() {
                    "已保存，正在重连…".to_owned()
                } else {
                    String::new()
                }
            })
            .text_size(px(12.0))
            .text_color(move || theme().primary),
        )
        .child(
            button()
                .on_press(move || {
                    store::save_settings(current_draft());
                    draft().with(|d| d.saved.set(true));
                    store::set_settings_open(false);
                })
                .accessibility_label("保存")
                .w_full()
                .py(px(13.0))
                .rounded(px(16.0))
                .items_center()
                .justify_center()
                .bg(move || theme().primary)
                .active(|s| s.opacity(0.75))
                .child(
                    text("保存并重连")
                        .text_size(px(15.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(move || theme().primary_foreground),
                ),
        )
}

fn provider_row(selected_signal: Signal<SharedString>) -> impl IntoElement {
    let mut row = view().flex_row().gap_2();
    for (value, label) in PROVIDERS {
        let selected = move || selected_signal.get().as_str() == value;
        row = row.child(
            button()
                .on_press(move || selected_signal.set(SharedString::from(value.to_owned())))
                .flex_1()
                .py(px(11.0))
                .rounded(px(14.0))
                .items_center()
                .justify_center()
                .border_1()
                .border_color(move || {
                    if selected() {
                        theme().primary
                    } else {
                        theme().border
                    }
                })
                .bg(move || {
                    if selected() {
                        theme().accent
                    } else {
                        theme().card
                    }
                })
                .child(
                    text(label)
                        .text_size(px(14.0))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(move || {
                            if selected() {
                                theme().accent_foreground
                            } else {
                                theme().foreground
                            }
                        }),
                ),
        );
    }
    row
}

fn field(
    label: &'static str,
    placeholder: &'static str,
    value: Signal<SharedString>,
    masked: bool,
) -> impl IntoElement {
    let mut input_el = input()
        .value(move || value.get().as_str().to_owned())
        .on_change(move |text: &str| value.set(SharedString::from(text.to_owned())))
        .placeholder(placeholder)
        .w_full()
        .px(px(14.0))
        .py(px(11.0))
        .rounded(px(14.0))
        .border_1()
        .border_color(move || theme().border)
        .bg(move || theme().muted)
        .text_size(px(14.5))
        .text_color(move || theme().foreground);
    if masked {
        input_el = input_el.masked(true);
    }
    view()
        .flex_col()
        .gap_2()
        .child(
            text(label)
                .text_size(px(12.5))
                .font_weight(FontWeight::MEDIUM)
                .text_color(move || theme().muted_foreground),
        )
        .child(input_el)
}

/// 抽屉「模型服务」项点击时调用：先关抽屉，再打开面板并载入当前值。
pub(crate) fn open_settings() {
    open_with(&store::current_settings());
    store::set_drawer(false);
    store::set_settings_open(true);
}
