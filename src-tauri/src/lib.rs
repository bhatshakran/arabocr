use std::{
    fs,
    sync::Mutex,
};

use tauri::{Manager, RunEvent};
use tauri_plugin_shell::{process::CommandChild, ShellExt};

const BACKEND_HOST: &str = "127.0.0.1";
const BACKEND_PORT: u16 = 17_853;
const BACKEND_PORT_TEXT: &str = "17853";

struct BackendProcess(Mutex<Option<CommandChild>>);

#[tauri::command]
fn backend_url() -> String {
    format!("http://{BACKEND_HOST}:{BACKEND_PORT}")
}

fn stop_backend(app: &tauri::AppHandle) {
    if let Some(mut child) = app.state::<BackendProcess>().0.lock().ok().and_then(|mut guard| guard.take()) {
        let _ = child.kill();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(BackendProcess(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![backend_url])
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            let app_config_dir = app.path().app_config_dir()?;
            fs::create_dir_all(&app_data_dir)?;
            fs::create_dir_all(&app_config_dir)?;

            // Do not prevent the bundled offline reader from opening if the optional sidecar fails.
            let sidecar = match app.shell().sidecar("mutalaah-backend") {
                Ok(command) => command,
                Err(error) => {
                    eprintln!("[mutalaah-backend] unavailable: {error}");
                    return Ok(());
                }
            };
            let command = sidecar.args([
                    "--host",
                    BACKEND_HOST,
                    "--port",
                    BACKEND_PORT_TEXT,
                    "--api-only",
                ])
                .envs([
                    (std::ffi::OsString::from("MUTALAAH_DATA_DIR"), app_data_dir.into_os_string()),
                    (std::ffi::OsString::from("MUTALAAH_CONFIG_DIR"), app_config_dir.into_os_string()),
                    (std::ffi::OsString::from("MUTALAAH_API_ONLY"), std::ffi::OsString::from("1")),
                ])
                .set_process_group(true);

            let (mut events, child) = match command.spawn() {
                Ok(process) => process,
                Err(error) => {
                    eprintln!("[mutalaah-backend] could not start: {error}");
                    return Ok(());
                }
            };
            *app.state::<BackendProcess>().0.lock().expect("backend state poisoned") = Some(child);

            tauri::async_runtime::spawn(async move {
                use tauri_plugin_shell::process::CommandEvent;
                while let Some(event) = events.recv().await {
                    match event {
                        CommandEvent::Stdout(bytes) => {
                            eprintln!("[mutalaah-backend] {}", String::from_utf8_lossy(&bytes));
                        }
                        CommandEvent::Stderr(bytes) => {
                            eprintln!("[mutalaah-backend:error] {}", String::from_utf8_lossy(&bytes));
                        }
                        CommandEvent::Terminated(payload) => {
                            eprintln!("[mutalaah-backend] terminated: {payload:?}");
                        }
                        _ => {}
                    }
                }
            });

            Ok(())
        });

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building Mutalaah");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            stop_backend(app_handle);
        }
    });
}
