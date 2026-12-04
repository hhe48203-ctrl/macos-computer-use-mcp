fn main() {
    let value = |name: &str| std::env::var(name).expect("benchmark fixture configuration");
    let url = tauri::Url::parse(&value("CU_COMPAT_URL")).expect("fixture URL");
    assert_eq!(url.scheme(), "http");
    assert_eq!(url.host_str(), Some("127.0.0.1"));
    assert!(url.port().is_some());
    let width = value("CU_COMPAT_WIDTH").parse().expect("fixture width");
    let height = value("CU_COMPAT_HEIGHT").parse().expect("fixture height");
    let title = value("CU_COMPAT_TITLE");
    tauri::Builder::default()
        .setup(move |app| {
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(url))
                .title(title)
                .inner_size(width, height)
                .center()
                .build()?
                .set_focus()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("run compatibility fixture");
}
