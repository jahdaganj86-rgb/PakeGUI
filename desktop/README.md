# Pake Actions Desktop

An independent Tauri desktop client for triggering the Windows builds from the Pake `Build App With Pake CLI` workflow.

## Requirements

- Node.js 22 or newer and pnpm
- Rust and the Windows build prerequisites listed in the [Tauri Windows guide](https://v2.tauri.app/start/prerequisites/#windows)
- A GitHub OAuth App with **Device Flow** enabled
- A target repository containing `.github/workflows/pake-cli.yaml`

Create an OAuth App under **GitHub Settings → Developer settings → OAuth Apps**, enable **Device Flow**, and enter its Client ID in the app. Device Flow does not need a client secret. The app requests `repo` and `workflow` scopes; the signed-in user must have permission to dispatch Actions workflows in the selected repository. The access token stays in memory and is discarded when the app closes or the user signs out.

## Development

```sh
cd desktop
pnpm install
pnpm tauri dev
```

Build the Windows MSI on Windows:

```powershell
cd desktop
pnpm install
pnpm tauri build
```

Choose the `windows-latest` x64 runner or the `windows-11-arm` ARM64 runner. The MSI is produced under `src-tauri/target/release/bundle/msi/`.