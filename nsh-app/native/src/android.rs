use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::CString;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::net::UnixStream as StdUnixStream;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use flate2::read::GzDecoder;
use libloading::Library;
use nsh_core::prelude::*;
use nsh_platform_android::{files_dir, load_native_library, read_asset};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{
    UnixStream,
    unix::{OwnedReadHalf, OwnedWriteHalf},
};
use tokio::sync::{mpsc, oneshot};

type PendingMap = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<String, String>>>>>;

struct Request {
    id: u64,
    method: String,
    params: Value,
}

#[derive(Clone)]
struct State {
    requests: mpsc::UnboundedSender<Request>,
    pending: PendingMap,
    dsh_home: PathBuf,
}

static STATE: OnceLock<Mutex<Option<State>>> = OnceLock::new();
static NOTIFICATION_TX: OnceLock<mpsc::UnboundedSender<String>> = OnceLock::new();
static NOTIFICATION_RX: OnceLock<Mutex<Option<mpsc::UnboundedReceiver<String>>>> = OnceLock::new();
static STARTED: AtomicBool = AtomicBool::new(false);
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

thread_local! {
    static NOTIFICATION_CALLBACK: RefCell<Option<Callback<String>>> = const { RefCell::new(None) };
    static NOTIFICATION_PUMP_STARTED: Cell<bool> = const { Cell::new(false) };
}

#[module]
pub struct Backend;

#[module]
impl Backend {
    pub async fn start(api_key: String, model: String) -> Result<(), String> {
        let files = files_dir().ok_or_else(|| "无法取得 Android filesDir".to_owned())?;
        let dsh_home = files.join("dsh-home");
        fs::create_dir_all(&dsh_home).map_err(|error| format!("创建 DSH_HOME 失败: {error}"))?;
        let _ = fs::remove_file(dsh_home.join("runtime-config.json"));
        // 安全性：在 Node 线程启动前设置进程环境，供内置 DSH 读取。
        unsafe {
            std::env::set_var("DEEPSEEK_API_KEY", &api_key);
            std::env::set_var("DSH_MODEL", &model);
        }
        if STARTED.swap(true, Ordering::SeqCst) {
            return Ok(());
        }
        match start_runtime(&files) {
            Ok(()) => Ok(()),
            Err(error) => {
                STARTED.store(false, Ordering::SeqCst);
                Err(error)
            }
        }
    }

    pub async fn request(method: String, params: String) -> Result<String, String> {
        let params: Value =
            serde_json::from_str(&params).map_err(|error| format!("无效 JSON 参数: {error}"))?;
        let state = STATE
            .get()
            .and_then(|state| state.lock().ok().and_then(|state| state.clone()))
            .ok_or_else(|| "DSH 尚未启动".to_owned())?;
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let (reply, response) = oneshot::channel();
        state
            .pending
            .lock()
            .map_err(|_| "DSH 状态锁不可用")?
            .insert(id, reply);
        if state.requests.send(Request { id, method, params }).is_err() {
            if let Ok(mut pending) = state.pending.lock() {
                pending.remove(&id);
            }
            return Err("DSH 通道已关闭".to_owned());
        }
        tokio::time::timeout(Duration::from_secs(120), response)
            .await
            .map_err(|_| {
                if let Ok(mut pending) = state.pending.lock() {
                    pending.remove(&id);
                }
                "DSH 请求超时".to_owned()
            })?
            .map_err(|_| "DSH 请求已取消".to_owned())?
    }

    pub async fn on_notification(#[args(json)] listener: Callback<String>) {
        NOTIFICATION_CALLBACK.with(|slot| *slot.borrow_mut() = Some(listener));
        if NOTIFICATION_PUMP_STARTED.with(|started| started.replace(true)) {
            return;
        }
        let receiver = NOTIFICATION_RX
            .get_or_init(|| Mutex::new(None))
            .lock()
            .ok()
            .and_then(|mut slot| slot.take());
        let Some(mut receiver) = receiver else { return };
        while let Some(frame) = receiver.recv().await {
            NOTIFICATION_CALLBACK.with(|slot| {
                if let Some(callback) = slot.borrow().as_ref() {
                    callback.post(frame);
                }
            });
        }
    }

    pub async fn stop() -> Result<(), String> {
        if let Some(state) = STATE
            .get()
            .and_then(|state| state.lock().ok().and_then(|state| state.clone()))
        {
            let _ = request_inner(&state, "shutdown".to_owned(), json!({})).await;
        }
        STARTED.store(false, Ordering::SeqCst);
        Ok(())
    }
}

async fn request_inner(state: &State, method: String, params: Value) -> Result<String, String> {
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let (reply, response) = oneshot::channel();
    state
        .pending
        .lock()
        .map_err(|_| "DSH 状态锁不可用")?
        .insert(id, reply);
    if state.requests.send(Request { id, method, params }).is_err() {
        if let Ok(mut pending) = state.pending.lock() {
            pending.remove(&id);
        }
        return Err("DSH 通道已关闭".to_owned());
    }
    tokio::time::timeout(Duration::from_secs(120), response)
        .await
        .map_err(|_| {
            if let Ok(mut pending) = state.pending.lock() {
                pending.remove(&id);
            }
            "DSH 请求超时".to_owned()
        })?
        .map_err(|_| "DSH 请求已取消".to_owned())?
}

fn start_runtime(files: &Path) -> Result<(), String> {
    let dsh_home = files.join("dsh-home");
    let workspace = files.join("workspace");
    fs::create_dir_all(&workspace).map_err(|error| format!("创建工作目录失败: {error}"))?;
    extract_runtime(files)?;

    load_native_library("node").map_err(|error| format!("加载 libnode.so 失败: {error}"))?;
    // SAFETY: Android loaded this packaged library before resolving its exported Node entry point.
    let library = unsafe { Library::new("libnode.so") }
        .map_err(|error| format!("打开 libnode.so 失败: {error}"))?;
    let start_fn = *unsafe {
        library.get::<unsafe extern "C" fn(i32, *mut *const std::ffi::c_char) -> i32>(
            b"_ZN4node5StartEiPPc\0",
        )
    }
    .map_err(|error| format!("找不到 node::Start: {error}"))?;
    Box::leak(Box::new(library));

    let socket_path = files.join("sidekick-dsh.sock");
    let _ = fs::remove_file(&socket_path);
    let host_path = files.join("dsh").join("src").join("host.mjs");
    if !host_path.is_file() {
        return Err("DSH 运行时资源不完整".to_owned());
    }

    let argv = vec![
        CString::new("sidekick-node").unwrap(),
        CString::new("--stack-size=8000").unwrap(),
        CString::new("--max-old-space-size=512").unwrap(),
        CString::new(host_path.to_string_lossy().into_owned()).unwrap(),
        CString::new(socket_path.to_string_lossy().into_owned()).unwrap(),
        CString::new(dsh_home.to_string_lossy().into_owned()).unwrap(),
        CString::new(workspace.to_string_lossy().into_owned()).unwrap(),
    ];
    let argc = argv.len() as i32;
    let log_path = dsh_home.join("logs").join("node-host.log");
    std::thread::Builder::new()
        .name("sidekick-node".into())
        .stack_size(16 * 1024 * 1024)
        .spawn(move || {
            let mut pointers: Vec<*const std::ffi::c_char> =
                argv.iter().map(|arg| arg.as_ptr()).collect();
            pointers.push(std::ptr::null());
            let code = unsafe { start_fn(argc, pointers.as_mut_ptr()) };
            append_log(&log_path, &format!("node::Start exited with {code}\n"));
        })
        .map_err(|error| format!("启动 Node 线程失败: {error}"))?;

    let stream = connect_socket(&socket_path)?;
    let (reader, writer) = stream.into_split();
    let pending: PendingMap = Arc::new(Mutex::new(HashMap::new()));
    let (requests, receiver) = mpsc::unbounded_channel::<Request>();
    let (notification_tx, notification_rx) = mpsc::unbounded_channel::<String>();
    let _ = NOTIFICATION_TX.set(notification_tx);
    let _ = NOTIFICATION_RX
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map(|mut slot| {
            *slot = Some(notification_rx);
        });
    spawn_writer(writer, receiver, Arc::clone(&pending));
    spawn_reader(reader, Arc::clone(&pending), NOTIFICATION_TX.get().cloned());

    STATE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "DSH 状态锁不可用")?
        .replace(State {
            requests,
            pending,
            dsh_home,
        });
    Ok(())
}

fn connect_socket(path: &Path) -> Result<UnixStream, String> {
    for _ in 0..600 {
        match StdUnixStream::connect(path) {
            Ok(stream) => {
                stream
                    .set_nonblocking(true)
                    .map_err(|error| format!("设置 socket 非阻塞失败: {error}"))?;
                return UnixStream::from_std(stream)
                    .map_err(|error| format!("接管 socket 失败: {error}"));
            }
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
    Err("等待 DSH 启动超时".to_owned())
}

fn spawn_writer(
    writer: OwnedWriteHalf,
    mut receiver: mpsc::UnboundedReceiver<Request>,
    pending: PendingMap,
) {
    std::thread::Builder::new()
        .name("sidekick-dsh-writer".into())
        .spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build();
            let Ok(runtime) = runtime else { return };
            runtime.block_on(async move {
                let mut writer = writer;
                while let Some(request) = receiver.recv().await {
                    let frame = json!({
                        "jsonrpc": "2.0",
                        "id": request.id,
                        "method": request.method,
                        "params": request.params,
                    });
                    let mut line = serde_json::to_vec(&frame).unwrap_or_default();
                    line.push(b'\n');
                    if let Err(error) = writer.write_all(&line).await {
                        let message = format!("写入 DSH 失败: {error}");
                        if let Some(reply) = pending
                            .lock()
                            .ok()
                            .and_then(|mut pending| pending.remove(&request.id))
                        {
                            let _ = reply.send(Err(message.clone()));
                        }
                        while let Some(request) = receiver.recv().await {
                            if let Some(reply) = pending
                                .lock()
                                .ok()
                                .and_then(|mut pending| pending.remove(&request.id))
                            {
                                let _ = reply.send(Err(message.clone()));
                            }
                        }
                        break;
                    }
                }
            });
        })
        .ok();
}

fn spawn_reader(
    reader: OwnedReadHalf,
    pending: PendingMap,
    notifications: Option<mpsc::UnboundedSender<String>>,
) {
    std::thread::Builder::new()
        .name("sidekick-dsh-reader".into())
        .spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build();
            let Ok(runtime) = runtime else { return };
            runtime.block_on(async move {
                let mut reader = reader;
                let mut buffer = Vec::new();
                let mut chunk = [0u8; 8192];
                loop {
                    let read = match reader.read(&mut chunk).await {
                        Ok(read) => read,
                        Err(_) => break,
                    };
                    if read == 0 {
                        break;
                    }
                    buffer.extend_from_slice(&chunk[..read]);
                    while let Some(position) = buffer.iter().position(|byte| *byte == b'\n') {
                        let line: Vec<u8> = buffer.drain(..=position).collect();
                        let Ok(text) = String::from_utf8(line) else {
                            continue;
                        };
                        let Ok(frame) = serde_json::from_str::<Value>(text.trim()) else {
                            continue;
                        };
                        handle_frame(&frame, &pending, notifications.as_ref());
                    }
                }
            });
        })
        .ok();
}

fn handle_frame(
    frame: &Value,
    pending: &PendingMap,
    notifications: Option<&mpsc::UnboundedSender<String>>,
) {
    if let Some(id) = frame.get("id").and_then(Value::as_u64) {
        if let Some(reply) = pending
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&id))
        {
            if let Some(error) = frame.get("error") {
                let code = error.get("code").and_then(Value::as_i64).unwrap_or(-32603);
                let message = error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("DSH 请求失败");
                let _ = reply.send(Err(format!("DSH {code}: {message}")));
            } else {
                let result = frame.get("result").cloned().unwrap_or(Value::Null);
                let _ = reply.send(Ok(
                    serde_json::to_string(&result).unwrap_or_else(|_| "null".to_owned())
                ));
            }
        }
        return;
    }
    if frame.get("method").is_some() {
        if let Some(sender) = notifications {
            let _ = sender.send(serde_json::to_string(frame).unwrap_or_else(|_| "{}".to_owned()));
        }
    }
}

fn extract_runtime(files: &Path) -> Result<(), String> {
    let version_asset = "@sidekick-native/dsh-runtime-version.txt";
    let runtime_asset = "@sidekick-native/dsh-runtime.tar.gz";
    let version = read_asset(version_asset).ok_or_else(|| "缺少 DSH 运行时版本资源".to_owned())?;
    let version_path = files.join("dsh-runtime-version.txt");
    if fs::read(&version_path).ok().as_deref() == Some(version.as_slice()) {
        let host = files.join("dsh").join("src").join("host.mjs");
        if host.is_file() {
            return Ok(());
        }
    }

    let archive = read_asset(runtime_asset).ok_or_else(|| "缺少 DSH 运行时资源包".to_owned())?;
    let destination = files.join("dsh");
    if destination.exists() {
        fs::remove_dir_all(&destination)
            .map_err(|error| format!("清理旧 DSH 运行时失败: {error}"))?;
    }
    fs::create_dir_all(&destination)
        .map_err(|error| format!("创建 DSH 运行时目录失败: {error}"))?;
    unpack_runtime(&archive, &destination)?;
    fs::write(version_path, version)
        .map_err(|error| format!("记录 DSH 运行时版本失败: {error}"))?;
    Ok(())
}

/// 逐条展开归档。Android 上 `fs::hard_link` 不可用，硬链接与符号链接条目都改为复制目标内容。
fn unpack_runtime(archive: &[u8], destination: &Path) -> Result<(), String> {
    let root = fs::canonicalize(destination)
        .map_err(|error| format!("定位 DSH 运行时目录失败: {error}"))?;
    let mut archive = tar::Archive::new(GzDecoder::new(archive));
    for entry in archive
        .entries()
        .map_err(|error| describe("遍历 DSH 运行时归档失败", error))?
    {
        let mut entry = entry.map_err(|error| describe("读取 DSH 运行时条目失败", error))?;
        let kind = entry.header().entry_type();
        let path = entry
            .path()
            .map_err(|error| describe("读取 DSH 运行时条目路径失败", error))?
            .into_owned();
        let target = entry_path(&root, &path)
            .ok_or_else(|| format!("归档条目路径越出运行时目录: {}", path.display()))?;
        if kind.is_dir() {
            fs::create_dir_all(&target)
                .map_err(|error| format!("创建目录 {} 失败: {error}", target.display()))?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("创建目录 {} 失败: {error}", parent.display()))?;
        }
        if kind.is_hard_link() || kind.is_symlink() {
            let link = entry
                .link_name()
                .map_err(|error| describe("读取归档链接目标失败", error))?
                .ok_or_else(|| "归档链接条目缺少目标".to_owned())?;
            let source = resolve_link(&root, &target, &link, kind.is_symlink())
                .ok_or_else(|| format!("归档链接目标越出运行时目录: {}", link.display()))?;
            copy_tree(&source, &target)?;
            continue;
        }
        entry
            .unpack(&target)
            .map_err(|error| describe(&format!("解压 {} 失败", target.display()), error))
            .map(|_| ())?;
    }
    Ok(())
}

fn entry_path(root: &Path, relative: &Path) -> Option<PathBuf> {
    let mut target = root.to_path_buf();
    for component in relative.components() {
        match component {
            Component::Normal(part) => target.push(part),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(target)
}

/// 解析归档链接目标：硬链接相对归档根目录，符号链接相对条目自身所在目录。
fn resolve_link(
    root: &Path,
    target: &Path,
    link: &Path,
    relative_to_entry: bool,
) -> Option<PathBuf> {
    let base = if relative_to_entry {
        target.parent()?
    } else {
        root
    };
    let mut resolved = base.to_path_buf();
    for component in link.components() {
        match component {
            Component::Normal(part) => resolved.push(part),
            Component::CurDir => {}
            Component::ParentDir => {
                if !resolved.starts_with(root) || resolved == root {
                    return None;
                }
                resolved.pop();
            }
            _ => return None,
        }
    }
    Some(resolved)
}

fn copy_tree(source: &Path, target: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(source)
        .map_err(|error| format!("读取 {} 失败: {error}", source.display()))?;
    if metadata.is_dir() {
        fs::create_dir_all(target)
            .map_err(|error| format!("创建目录 {} 失败: {error}", target.display()))?;
        for entry in fs::read_dir(source)
            .map_err(|error| format!("读取目录 {} 失败: {error}", source.display()))?
        {
            let entry =
                entry.map_err(|error| format!("读取目录 {} 失败: {error}", source.display()))?;
            copy_tree(&entry.path(), &target.join(entry.file_name()))?;
        }
        return Ok(());
    }
    if !metadata.is_file() {
        return Err(format!("归档链接目标不是普通文件: {}", source.display()));
    }
    fs::copy(source, target)
        .map(|_| ())
        .map_err(|error| format!("复制 {} 失败: {error}", target.display()))
}

fn describe(label: &str, error: impl std::error::Error) -> String {
    let mut message = format!("{label}: {error}");
    let mut source = error.source();
    while let Some(current) = source {
        message.push_str(&format!(" (原因: {current})"));
        source = current.source();
    }
    message
}

fn append_log(path: &Path, message: &str) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(message.as_bytes());
    }
}
