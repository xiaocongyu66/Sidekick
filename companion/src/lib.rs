//! 暖灯：情感陪伴聊天 app（nsh 纯 Rust，后端为内嵌的 harn agent）。
//!
//! 界面：顶栏（菜单 / 角色 / 导入）、消息流（用户右对齐 / 角色左对齐带头像 /
//! 系统行居中）、底部浮动输入栏，左侧是一张抽屉菜单（会话、模型服务、关于），
//! 抽屉底部放用户信息。模型服务用底部 sheet 配置。图标一律用文字符号。

mod bridge;
mod card;
mod panel;
mod prompt;
mod settings;
mod store;

use nsh_base::{button, input, theme};
use nsh_core::element::{Position, SharedString};
use nsh_core::prelude::*;

use store::Role;

/// UI 组件集（`nsh.json` 的 `"rust"`）。
#[native_module("companion/native")]
fn native(registry: &mut Registry) {
    registry.register::<App>();
}

/// App 根：主界面、抽屉、设置面板叠在一起。
#[component]
pub fn App() -> impl IntoElement {
    bridge::start(store::initial_settings());
    view()
        .flex_1()
        .relative()
        .bg(move || theme().background)
        .child(chat())
        .child(drawer())
        .child(panel::settings_panel())
}

fn chat() -> impl IntoElement {
    view()
        .flex_1()
        .flex_col()
        .child(header())
        .child(
            virtual_list(store::message_count, message_row)
                .keys(store::message_ids)
                .estimated_item_size(px(64.0))
                .initial_scroll_at_end()
                .footer(feed_footer())
                .flex_1(),
        )
        .child(composer())
}

/// 列表底部：正在输入的气泡 + 给输入栏留出的空隙。
fn feed_footer() -> impl IntoElement {
    view()
        .w_full()
        .flex_col()
        .child(when(store::is_busy, typing_row))
        .child(view().h(px(12.0)))
}

// ───────────────────────────── 顶栏 ─────────────────────────────

/// 顶栏：左侧菜单键、头像与名字、右侧导入。
fn header() -> impl IntoElement {
    view()
        .flex_row()
        .items_center()
        .gap_2()
        .px_3()
        .pt_safe_area_plus(px(12.0))
        .pb_3()
        .child(menu_button())
        .child(
            view()
                .size(px(40.0))
                .rounded_full()
                .items_center()
                .justify_center()
                .overflow_hidden()
                .bg(move || theme().primary)
                .child(avatar_initial(17.0)),
        )
        .child(
            view()
                .flex_1()
                .gap(px(2.0))
                .child(
                    text(character_label)
                        .text_size(px(16.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(move || theme().foreground),
                )
                .child(
                    text(move || {
                        if store::is_busy() {
                            "正在回复…".to_owned()
                        } else {
                            "在线 · 陪你说说话".to_owned()
                        }
                    })
                    .text_size(px(11.5))
                    .text_color(move || theme().muted_foreground),
                ),
        )
        .child(
            button()
                .on_press(import_card)
                .accessibility_label("导入角色卡")
                .px(px(12.0))
                .py(px(7.0))
                .rounded_full()
                .bg(move || theme().secondary)
                .active(|s| s.opacity(0.6))
                .child(
                    text("导入")
                        .text_size(px(12.5))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(move || theme().secondary_foreground),
                ),
        )
}

/// 左上角的菜单键（三条横线）。
fn menu_button() -> impl IntoElement {
    button()
        .on_press(move || store::set_drawer(true))
        .accessibility_label("打开菜单")
        .size(px(38.0))
        .rounded(px(12.0))
        .items_center()
        .justify_center()
        .active(|s| s.bg(move || theme().muted))
        .child(
            view()
                .flex_col()
                .gap(px(4.0))
                .child(bar(16.0))
                .child(bar(11.0))
                .child(bar(14.0)),
        )
}

fn bar(width: f32) -> impl IntoElement {
    view()
        .w(px(width))
        .h(px(2.0))
        .rounded_full()
        .bg(move || theme().foreground)
}

fn character_label() -> String {
    store::character_name()
        .map(|name| name.as_str().to_owned())
        .unwrap_or_else(|| "暖灯".into())
}

fn avatar_initial(size: f32) -> impl IntoElement {
    text(move || {
        store::character_name()
            .and_then(|name| name.as_str().chars().next().map(|c| c.to_string()))
            .unwrap_or_else(|| "灯".into())
    })
    .text_size(px(size))
    .font_weight(FontWeight::SEMIBOLD)
    .text_color(move || theme().primary_foreground)
}

// ───────────────────────────── 输入栏 ─────────────────────────────

fn composer() -> impl IntoElement {
    view()
        .w_full()
        .flex_row()
        .items_end()
        .gap_2()
        .px_4()
        .pt_2()
        .pb_keyboard_plus(px(10.0))
        .child(
            input()
                .value(move || store::draft_text().as_str().to_owned())
                .on_change(move |value: &str| {
                    store::set_draft(SharedString::from(value.to_owned()))
                })
                .on_submit(move |_: &str| store::submit())
                .placeholder("和暖灯说说话…")
                .flex_1()
                .max_h(px(132.0))
                .px(px(16.0))
                .py(px(12.0))
                .rounded(px(22.0))
                .border_1()
                .border_color(move || theme().border)
                .bg(move || theme().card)
                .text_size(px(15.0))
                .text_color(move || theme().foreground),
        )
        .child(
            button()
                .disabled(move || store::is_busy() || store::draft_text().trim().is_empty())
                .on_press(store::submit)
                .accessibility_label("发送")
                .size(px(46.0))
                .rounded_full()
                .items_center()
                .justify_center()
                .bg(move || theme().primary)
                .active(|s| s.opacity(0.7))
                .disabled_style(|s| s.opacity(0.35))
                .child(
                    text("➤")
                        .text_size(px(18.0))
                        .text_color(move || theme().primary_foreground),
                ),
        )
}

fn import_card() {
    spawn(async move {
        use nsh_core::file_dialog::FileFilter;
        use nsh_core::picker::FilePickRequest;
        let request =
            FilePickRequest::new(false, 1).filter(FileFilter::new("角色卡", ["png", "json"]));
        let picked = pick_files(request).await;
        if let Some(file) = picked.first() {
            store::load_card(file.data.bytes().to_vec());
        }
    });
}

// ───────────────────────────── 抽屉 ─────────────────────────────

/// 左侧抽屉：遮罩 + 面板，只在打开时挂载。
fn drawer() -> impl IntoElement {
    when(store::drawer_open, drawer_overlay).into_element()
}

fn drawer_overlay() -> impl IntoElement {
    view()
        .absolute()
        .inset(px(0.0))
        .flex_row()
        .child(
            view()
                .w(px(288.0))
                .h_full()
                .bg(move || theme().card)
                .border_r(px(1.0))
                .border_color(move || theme().border)
                .child(panel_body()),
        )
        .child(
            // 遮罩：点一下关掉。
            button()
                .on_press(move || store::set_drawer(false))
                .accessibility_label("关闭菜单")
                .flex_1()
                .h_full()
                .bg(theme().foreground.opacity(0.28)),
        )
}

fn panel_body() -> impl IntoElement {
    view()
        .flex_1()
        .flex_col()
        .pt_safe_area_plus(px(14.0))
        .pb_safe_area_plus(px(14.0))
        .child(
            view()
                .flex_col()
                .gap_1()
                .px_4()
                .pb_3()
                .child(
                    text("暖灯")
                        .text_size(px(20.0))
                        .font_weight(FontWeight::BOLD)
                        .text_color(move || theme().foreground),
                )
                .child(
                    text("情感陪伴 · 本地 Agent")
                        .text_size(px(12.0))
                        .text_color(move || theme().muted_foreground),
                ),
        )
        .child(
            view()
                .flex_col()
                .gap(px(4.0))
                .px_3()
                .child(nav_item("会话", || store::set_drawer(false)))
                .child(nav_item("模型服务", panel::open_settings))
                .child(nav_item("关于", about)),
        )
        .child(view().flex_1())
        .child(user_footer())
}

/// 抽屉里的菜单项。
fn nav_item(label: &'static str, on_press: impl Fn() + 'static) -> impl IntoElement {
    button()
        .on_press(on_press)
        .px(px(14.0))
        .py(px(12.0))
        .rounded(px(14.0))
        .bg(theme().card)
        .active(|s| s.bg(move || theme().muted))
        .child(
            text(label)
                .text_size(px(15.0))
                .font_weight(FontWeight::MEDIUM)
                .text_color(move || theme().foreground),
        )
}

/// 「关于」：往对话里放一行版本信息。
fn about() {
    store::push_info("暖灯 · 情感陪伴 Agent（harn + nsh）".into());
    store::set_drawer(false);
}

/// 抽屉底部：用户头像与名字，以及模型服务状态。
fn user_footer() -> impl IntoElement {
    view()
        .flex_row()
        .items_center()
        .gap_3()
        .mx_3()
        .p_3()
        .rounded(px(16.0))
        .bg(move || theme().muted)
        .child(
            view()
                .size(px(38.0))
                .rounded_full()
                .items_center()
                .justify_center()
                .bg(move || theme().accent)
                .child(
                    text("我")
                        .text_size(px(15.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(move || theme().accent_foreground),
                ),
        )
        .child(
            view()
                .flex_1()
                .gap(px(2.0))
                .child(
                    text("我")
                        .text_size(px(14.0))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(move || theme().foreground),
                )
                .child(
                    text(provider_summary)
                        .text_size(px(11.5))
                        .text_color(move || theme().muted_foreground),
                ),
        )
}

fn provider_summary() -> String {
    let settings = store::current_settings();
    match settings.provider_choice() {
        Some(provider) if settings.has_key() => format!("{provider} · 已配置"),
        Some(provider) => format!("{provider} · 未填 API Key"),
        None => "自动 · 未配置 API Key".to_owned(),
    }
}

// ───────────────────────────── 消息 ─────────────────────────────

fn message_row(at: Position) -> impl IntoElement {
    let index = at.index();
    let role = move || {
        store::message_at(index)
            .map(|message| message.role)
            .unwrap_or(Role::Info)
    };

    view()
        .w_full()
        .px_4()
        .py_1()
        .child(dynamic(move || match role() {
            Role::User => user_bubble(index).into_element(),
            Role::Assistant => assistant_bubble(index).into_element(),
            Role::Info => info_line(index).into_element(),
        }))
}

fn body_of(index: usize) -> impl Fn() -> SharedString + 'static {
    move || {
        store::message_at(index)
            .map(|message| message.text)
            .unwrap_or_default()
    }
}

fn user_bubble(index: usize) -> impl IntoElement {
    view().w_full().flex_row().justify_end().child(
        view()
            .max_w(relative(0.78))
            .px(px(15.0))
            .py(px(10.0))
            .rounded(px(20.0))
            .rounded_br(px(6.0))
            .border_curve(BorderCurve::Continuous)
            .bg(move || theme().primary)
            .child(
                text(body_of(index))
                    .select_text()
                    .text_size(px(15.0))
                    .line_height(px(23.0))
                    .text_color(move || theme().primary_foreground),
            ),
    )
}

fn assistant_bubble(index: usize) -> impl IntoElement {
    view()
        .w_full()
        .flex_row()
        .items_start()
        .gap_2()
        .child(bubble_avatar())
        .child(
            view()
                .max_w(relative(0.76))
                .px(px(15.0))
                .py(px(10.0))
                .rounded(px(20.0))
                .rounded_bl(px(6.0))
                .border_curve(BorderCurve::Continuous)
                .bg(move || theme().muted)
                .border_1()
                .border_color(move || theme().border)
                .child(
                    text(body_of(index))
                        .select_text()
                        .text_size(px(15.0))
                        .line_height(px(23.0))
                        .text_color(move || theme().foreground),
                ),
        )
}

fn bubble_avatar() -> impl IntoElement {
    view()
        .size(px(30.0))
        .rounded_full()
        .items_center()
        .justify_center()
        .overflow_hidden()
        .bg(move || theme().accent)
        .child(
            text(move || {
                store::character_name()
                    .and_then(|name| name.as_str().chars().next().map(|c| c.to_string()))
                    .unwrap_or_else(|| "灯".into())
            })
            .text_size(px(14.0))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(move || theme().accent_foreground),
        )
}

fn info_line(index: usize) -> impl IntoElement {
    view()
        .w_full()
        .flex_row()
        .justify_center()
        .py(px(2.0))
        .child(
            text(body_of(index))
                .text_center()
                .text_size(px(12.0))
                .text_color(move || theme().muted_foreground),
        )
}

/// 「正在输入」：角色气泡里三颗脉动的点。
fn typing_row() -> impl IntoElement {
    view()
        .w_full()
        .flex_row()
        .items_end()
        .gap_2()
        .px_4()
        .py_1()
        .child(bubble_avatar())
        .child(
            view()
                .flex_row()
                .items_center()
                .gap(px(5.0))
                .px(px(16.0))
                .py(px(14.0))
                .rounded(px(20.0))
                .rounded_bl(px(6.0))
                .border_curve(BorderCurve::Continuous)
                .bg(move || theme().muted)
                .border_1()
                .border_color(move || theme().border)
                .child(dot(0))
                .child(dot(1))
                .child(dot(2)),
        )
}

fn dot(order: u32) -> impl IntoElement {
    view()
        .size(px(7.0))
        .rounded_full()
        .bg(move || theme().muted_foreground)
        .opacity(0.5)
        .animation(
            KeyframeAnimation::new(Keyframes::Pulse)
                .duration(1000.0)
                .delay(order as f32 * 160.0),
        )
}
