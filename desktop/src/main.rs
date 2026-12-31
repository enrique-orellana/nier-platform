#![windows_subsystem = "windows"]

use gpui::{
    App, Application, Bounds, Context, FontWeight, Image, ImageFormat, ObjectFit, Timer,
    TitlebarOptions, Window, WindowBounds, WindowOptions, div, img, prelude::*, px, rgb, size,
};
use std::{
    env,
    fs::File,
    io::{self, BufRead, BufReader},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Arc,
    sync::mpsc::{self, Receiver},
    thread,
    time::Duration,
};

const SERVICES: [(&str, &str); 5] = [
    ("Database", "PostgreSQL"),
    ("Editor", "Editor and API"),
    ("Renderer", "Remotion"),
    ("Audio", "Whisper and YAMNet"),
    ("Ollama", "Ollama"),
];
const ACCENT: u32 = 0xbafa82;
const MUTED: u32 = 0xa2acb8;
const TXT: u32 = 0xf3f6fa;

fn logs() -> PathBuf {
    PathBuf::from(env::var_os("LOCALAPPDATA").unwrap()).join("OpenShorts")
}

fn open_editor() -> bool {
    for base in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
        if let Some(dir) = env::var_os(base) {
            let path = PathBuf::from(dir).join("BraveSoftware/Brave-Browser/Application/brave.exe");
            if path.exists() {
                return Command::new(path)
                    .arg("--app=http://localhost:18575/")
                    .spawn()
                    .is_ok();
            }
        }
    }
    false
}

struct Panel {
    logo: Arc<Image>,
    process: Option<Child>,
    events: Option<Receiver<[String; 2]>>,
    states: [String; 5],
    phase: &'static str,
    message: String,
}

impl Panel {
    fn new(cx: &mut Context<Self>) -> Self {
        let mut panel = Self {
            logo: Arc::new(Image::from_bytes(
                ImageFormat::Png,
                include_bytes!("../../dashboard/public/logo-openshorts.png").to_vec(),
            )),
            process: None,
            events: None,
            states: Default::default(),
            phase: "Stopped",
            message: String::new(),
        };
        panel.start();
        cx.spawn(async move |this, cx| {
            loop {
                Timer::after(Duration::from_millis(250)).await;
                if this.update(cx, |panel, cx| panel.poll(cx)).is_err() {
                    break;
                }
            }
        })
        .detach();
        panel
    }

    fn launch(&mut self) -> io::Result<()> {
        // The installed binary lives in <checkout>/.local-data/desktop.
        let tools = env::current_exe()?.parent().unwrap().to_path_buf();
        let root = tools.parent().and_then(|p| p.parent()).unwrap();
        std::fs::create_dir_all(logs())?;
        let mut process = Command::new(tools.join("runtime/Scripts/python.exe"))
            .args(["-u", "desktop/supervisor.py"])
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(
                File::options()
                    .create(true)
                    .append(true)
                    .open(logs().join("session.log"))?,
            )
            .creation_flags(0x08000000)
            .spawn()?;
        let reader = BufReader::new(process.stdout.take().unwrap());
        let (send, receive) = mpsc::channel();
        thread::spawn(move || {
            for line in reader.lines().map_while(Result::ok) {
                if let Ok(event) = serde_json::from_str::<[String; 2]>(&line) {
                    if send.send(event).is_err() {
                        break;
                    }
                }
            }
        });
        self.process = Some(process);
        self.events = Some(receive);
        Ok(())
    }

    fn start(&mut self) {
        if self.process.is_some() {
            return;
        }
        self.states.fill("Waiting".into());
        self.phase = "Starting";
        self.message = "Checking local services…".into();
        if self.launch().is_err() {
            self.phase = "Unable to start";
            self.states.fill("Off".into());
            self.message = "Run desktop setup to repair the installation.".into();
        }
    }

    fn stop(&mut self) {
        if let Some(p) = &mut self.process {
            self.phase = "Stopping";
            self.message = "Closing services and saving the database…".into();
            drop(p.stdin.take());
        }
    }

    fn open(&mut self) {
        if !open_editor() {
            self.message = "Open http://localhost:18575 in Brave.".into();
        }
    }

    fn poll(&mut self, cx: &mut Context<Self>) {
        let Some(events) = self.events.as_ref() else {
            return;
        };
        let updates: Vec<_> = events.try_iter().collect();
        for [name, state] in updates {
            if let Some(i) = SERVICES.iter().position(|(key, _)| *key == name) {
                if state == "Port in use" || state == "Failed" {
                    self.phase = "Unable to start";
                    self.message = format!("{} · {}. Check the logs.", SERVICES[i].1, state);
                }
                self.states[i] = state;
            } else if name == "Session" && state == "Ready" && self.phase == "Starting" {
                self.phase = "Running";
                self.message = "Finish active jobs before stopping services.".into();
                self.open();
            }
            cx.notify();
        }
        if let Some(child) = &mut self.process {
            if let Ok(Some(exit)) = child.try_wait() {
                self.process = None;
                self.events = None;
                for status in &mut self.states {
                    if !matches!(status.as_str(), "External" | "Failed" | "Port in use") {
                        *status = "Off".into();
                    }
                }
                if self.phase != "Unable to start" {
                    if self.phase == "Stopping" && exit.success() {
                        self.phase = "Stopped";
                        self.message = "Desktop services are off.".into();
                    } else {
                        self.phase = "Services stopped";
                        self.message = "Check the session log before restarting.".into();
                    }
                }
                cx.notify();
            }
        }
    }
}

impl Render for Panel {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let running = self.phase == "Running";
        let active = self.process.is_some();
        let busy = self.phase == "Stopping";
        let button = |label: &'static str, primary: bool| {
            div()
                .id(label)
                .px_4()
                .py_2()
                .rounded_md()
                .cursor_pointer()
                .text_size(px(14.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(rgb(if primary { 0x142316 } else { TXT }))
                .bg(rgb(if primary { ACCENT } else { 0x2a3039 }))
                .hover(|v| v.opacity(0.82))
                .child(label)
        };
        div()
            .size_full()
            .flex()
            .flex_col()
            .p_6()
            .gap_4()
            .bg(rgb(0x11151b))
            .text_color(rgb(TXT))
            .font_family("Segoe UI")
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_3()
                    .child(
                        img(self.logo.clone())
                            .size(px(34.))
                            .object_fit(ObjectFit::Contain),
                    )
                    .child(
                        div()
                            .flex_1()
                            .text_size(px(26.))
                            .font_weight(FontWeight::BOLD)
                            .child("OpenShorts"),
                    )
                    .child(
                        div()
                            .text_size(px(14.))
                            .text_color(rgb(if running { ACCENT } else { MUTED }))
                            .child(self.phase),
                    ),
            )
            .child(div().flex().flex_col().flex_1().justify_around().children(
                SERVICES.iter().enumerate().map(|(i, (_, title))| {
                    let s = &self.states[i];
                    let color = match s.as_str() {
                        "Ready" => ACCENT,
                        "External" => 0x84bffc,
                        "Starting" => 0xf4c26a,
                        "Failed" | "Port in use" => 0xff9189,
                        _ => MUTED,
                    };
                    div()
                        .flex()
                        .items_center()
                        .gap_3()
                        .h(px(47.))
                        .border_b_1()
                        .border_color(rgb(0x292f37))
                        .child(div().size(px(8.)).rounded_full().bg(rgb(color)))
                        .child(div().flex_1().text_size(px(15.)).child(*title))
                        .child(
                            div()
                                .text_size(px(13.))
                                .text_color(rgb(color))
                                .child(s.clone()),
                        )
                }),
            ))
            .child(
                div()
                    .text_color(rgb(MUTED))
                    .text_size(px(13.))
                    .child(self.message.clone()),
            )
            .child(
                div()
                    .flex()
                    .gap_2()
                    .items_center()
                    .child(button("Logs", false).on_click(|_, _, _| {
                        let _ = Command::new("explorer.exe").arg(logs()).spawn();
                    }))
                    .child(div().flex_1())
                    .when(!busy, |v| {
                        v.child(
                            button(if active { "Stop all" } else { "Start all" }, !active)
                                .on_click(cx.listener(|panel, _, _, cx| {
                                    if panel.process.is_some() {
                                        panel.stop();
                                    } else {
                                        panel.start();
                                    }
                                    cx.notify();
                                })),
                        )
                    })
                    .when(running, |v| {
                        v.child(button("Open editor", true).on_click(cx.listener(
                            |panel, _, _, cx| {
                                panel.open();
                                cx.notify();
                            },
                        )))
                    }),
            )
    }
}

fn main() {
    Application::new().run(|cx: &mut App| {
        cx.on_window_closed(|cx| {
            if cx.windows().is_empty() {
                cx.quit();
            }
        })
        .detach();
        let dimensions = size(px(460.), px(440.));
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(Bounds::centered(
                    None, dimensions, cx,
                ))),
                window_min_size: Some(dimensions),
                titlebar: Some(TitlebarOptions {
                    title: Some("OpenShorts Desktop".into()),
                    ..Default::default()
                }),
                ..Default::default()
            },
            |_, cx| cx.new(Panel::new),
        )
        .unwrap();
        cx.activate(true);
    });
}
