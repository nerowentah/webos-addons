use devmode_companion::auth;
use devmode_companion::devmode::FsSource;
use devmode_companion::server::{serve, Ctx};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;

const DEFAULT_PORT: u16 = 9981;
const DEFAULT_SECRET_FILE: &str = "/var/lib/devmode-companion/secret";
const USAGE: &str =
    "usage: devmode-companion [--port N] [--bind ADDR] [--secret-file PATH] [--print-secret]";

struct Args {
    port: u16,
    bind: String,
    secret_file: PathBuf,
    print_secret: bool,
}

fn parse_args(mut it: impl Iterator<Item = String>) -> Result<Args, String> {
    let mut args = Args {
        port: DEFAULT_PORT,
        bind: "0.0.0.0".into(),
        secret_file: DEFAULT_SECRET_FILE.into(),
        print_secret: false,
    };
    while let Some(flag) = it.next() {
        match flag.as_str() {
            "--port" => {
                let port: u16 = it
                    .next()
                    .and_then(|v| v.parse().ok())
                    .ok_or("--port needs a number")?;
                if port < 1024 || port == 9991 || port == 9922 {
                    return Err("--port must be 1024-65535 and not 9991 or 9922".into());
                }
                args.port = port;
            }
            "--bind" => args.bind = it.next().ok_or("--bind needs an address")?,
            "--secret-file" => {
                args.secret_file = it.next().ok_or("--secret-file needs a path")?.into()
            }
            "--print-secret" => args.print_secret = true,
            _ => return Err(format!("unknown option {flag}")),
        }
    }
    Ok(args)
}

fn write_private(path: &Path, text: &str) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)?.write_all(text.as_bytes())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

fn load_or_create_secret(path: &Path) -> io::Result<String> {
    if let Ok(text) = fs::read_to_string(path) {
        if auth::is_valid_secret(text.trim()) {
            return Ok(text.trim().to_string());
        }
    }
    let mut bytes = [0u8; auth::SECRET_LEN];
    File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    let secret = auth::secret_from_bytes(&bytes).expect("enough bytes");
    write_private(path, &secret)?;
    Ok(secret)
}

fn run() -> Result<(), String> {
    let args = parse_args(std::env::args().skip(1)).map_err(|e| format!("{e}\n{USAGE}"))?;
    let secret = load_or_create_secret(&args.secret_file)
        .map_err(|e| format!("cannot read or create {}: {e}", args.secret_file.display()))?;
    if args.print_secret {
        println!("{}", auth::display(&secret));
        return Ok(());
    }
    let listener = TcpListener::bind((args.bind.as_str(), args.port))
        .map_err(|e| format!("cannot listen on {}:{}: {e}", args.bind, args.port))?;
    println!(
        "devmode-companion listening on {}:{} (pairing secret: {})",
        args.bind,
        args.port,
        args.secret_file.display()
    );
    serve(
        listener,
        Arc::new(Ctx::new(secret, "native", Box::new(FsSource::default()))),
    );
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("devmode-companion: {message}");
            ExitCode::FAILURE
        }
    }
}
