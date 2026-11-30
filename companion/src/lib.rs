//! 暖灯：情感陪伴聊天 app（nsh 纯 Rust，后端为内嵌的 harn agent）。
//!
//! UI 三层：顶栏（角色与导入）、消息流（用户右对齐 / 角色左对齐带头像 /
//! 系统行居中）、底部浮动输入栏。图标一律用文字符号，避免缺字体。

mod bridge;
mod card;
mod prompt;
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

/// App 根：主题底色上的一屏聊天。
#[component]
pub fn App() -> impl IntoElement {
    bridge::start();
    view().flex_1().bg(move || theme().background).child(chat())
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

/// 列表底部：正在输入的气泡 + 给浮层输入栏留出的空隙。
fn feed_footer() -> impl IntoElement {
    view()
        .w_full()
        .flex_col()
        .child(when(store::is_busy, typing_row))
        .child(view().h(px(12.0)))
}

/// 顶栏：圆形头像 + 角色名 + 在线状态，右侧是导入入口。
fn header() -> impl IntoElement {
    view()
        .flex_row()
        .items_center()
        .gap_3()
        .px_4()
        .pt_safe_area_plus(px(12.0))
        .pb_3()
        .child(
            view()
                .size(px(42.0))
                .rounded_full()
                .items_center()
                .justify_center()
                .overflow_hidden()
                .bg(move || theme().primary)
                .child(avatar_initial(18.0)),
        )
        .child(
            view()
                .flex_1()
                .gap(px(3.0))
                .child(
                    text(move || {
                        store::character_name()
                            .map(|name| name.as_str().to_owned())
                            .unwrap_or_else(|| "暖灯".into())
                    })
                    .text_size(px(17.0))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(move || theme().foreground),
                )
                .child(
                    view()
                        .flex_row()
                        .items_center()
                        .gap(px(6.0))
                        .child(view().size(px(6.0)).rounded_full().bg(move || {
                            if store::is_busy() {
                                theme().muted_foreground
                            } else {
                                theme().primary
                            }
                        }))
                        .child(
                            text(move || {
                                if store::is_busy() {
                                    "正在回复…".to_owned()
                                } else {
                                    "在线 · 陪你说说话".to_owned()
                                }
                            })
                            .text_size(px(12.0))
                            .text_color(move || theme().muted_foreground),
                        ),
                ),
        )
        .child(
            button()
                .on_press(import_card)
                .accessibility_label("导入角色卡")
                .px(px(14.0))
                .py(px(8.0))
                .rounded_full()
                .bg(move || theme().secondary)
                .active(|s| s.opacity(0.6))
                .child(
                    text("导入")
                        .text_size(px(13.0))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(move || theme().secondary_foreground),
                ),
        )
}

/// 头像里的名字首字。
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

/// 底部输入栏：圆角输入框 + 圆形发送键，随键盘上浮。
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

/// 选一个角色卡文件（PNG/JSON），交给后台解析热重载。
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

/// 一条消息：用户右对齐主色气泡，角色左对齐（带头像），系统行居中灰字。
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

/// 一条消息的正文绑定。
fn body_of(index: usize) -> impl Fn() -> SharedString + 'static {
    move || {
        store::message_at(index)
            .map(|message| message.text)
            .unwrap_or_default()
    }
}

/// 用户气泡：整行右对齐、主色、右下角略尖。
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

/// 角色气泡：整行左对齐 + 头像，浅色底、左下角略尖。
fn assistant_bubble(index: usize) -> impl IntoElement {
    view()
        .w_full()
        .flex_row()
        .items_start()
        .gap_2()
        .child(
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
                ),
        )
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

/// 系统 / 提示行：整行居中、小号灰字。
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
        .child(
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
                ),
        )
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

/// 一颗脉动的点，按序号错开节奏。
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
