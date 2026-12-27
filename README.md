# lokalyft README

lokalyft is a Visual Studio Code extension that provides enhanced local development capabilities.

## Activity Bar

Open **Lokalyft** in the Activity Bar to access **App Services**. Run or stop all configured apps, or control each app individually and open its terminal. Pending repositories offer a **Clone to Run** action that clones all pending repositories.

Run All starts configured apps that are not already running; pending repositories must be cloned first. Running status follows the extension's app terminals. If shell integration is unavailable, the extension cannot detect when an app command exits.

Select either repository panel heading to collapse or expand its list of cloned or pending repositories. The pending list also offers an action to clone all pending repositories.

Use the gear menu in the Actions view title to add, find, or clone repositories, or open the configuration.

When the shared configuration is empty, the sidebar shows a setup welcome screen. Add a repository, open the configuration, or skip to the Actions panel. The Actions panel appears automatically once a valid configuration is saved. Invalid configurations show an error and a link to open the configuration.

## Clone and set up repositories

Run **Lokalyft: Add Repository** from the Command Palette or sidebar and enter a remote Git URL. The folder name is derived from the URL; canceling leaves the configuration unchanged. This command only updates configuration. New entries have `pendingDiscovery: true` and no branch or package manager until cloning. Use **Clone and Set Up Repositories** to clone the remote's default branch, discover the package manager and apps, and install dependencies. App script arguments and the host app can be configured by editing the configuration.

For repositories already cloned locally, choose **Find Local Repositories** and select a root folder. Lokalyft searches the root and its subfolders for Git repositories and worktrees, excluding dependency folders and symbolic links. Select which discovered repositories to add from the multi-select list. New entries use the origin URL (or the local path if there is no origin), the origin's default branch or the checked-out branch, and pnpm when a `pnpm-lock.yaml` exists; otherwise they use npm. Lokalyft also finds app folders containing a `package.json` with a nonempty `dev`, `start`, or `serve` script (preferring them in that order) and adds those apps automatically. Invalid app manifests are reported in the Lokalyft output. Existing entries with the same name and URL, or the same name and current path, keep their settings; newly found app folders are added without replacing existing app settings. Conflicting names, password-bearing URLs, and repositories without a discoverable branch are skipped and reported in the Lokalyft output. Discovery does not clone, install, or change the shared repository root.

The find and clone folder pickers start at the last folder selected in either picker. Before the first selection, they start at the current local workspace folder, or the home folder if none is open.

Run **Lokalyft: Open Configuration** from the Command Palette to open the shared configuration. On first use, Lokalyft copies the bundled example to its user storage. Edit and save it to configure your repositories:

```json
{
  "repositoryDirectory": "",
  "hostApp": "frontend/web",
  "repositories": [
    {
      "name": "frontend",
      "mainBranch": "main",
      "url": "https://github.com/example/frontend.git",
      "packageManager": "pnpm",
      "directory": "",
      "apps": [
        { "name": "web", "directory": ".", "runCommand": "dev" },
        { "name": "admin", "directory": "apps/admin", "runCommand": "dev" }
      ]
    },
    {
      "name": "backend",
      "mainBranch": "master",
      "url": "git@github.com:example/backend.git",
      "packageManager": "npm",
      "directory": "",
      "apps": [
        { "name": "api", "directory": ".", "runCommand": "start" }
      ]
    }
  ]
}
```

`repositoryDirectory` is empty until a repository root is selected. Run **Lokalyft: Clone and Set Up Repositories** from the Command Palette and select the parent folder where pending repositories should be cloned. A Clone link with the pending count appears in the Actions view while repositories are pending. The command clones only entries marked `pendingDiscovery: true`, using the default branch, and saves discovered details before installing. Existing configured repositories are not cloned. The selected path is saved as `repositoryDirectory` if no shared root is already configured; each cloned repository also receives its own folder path. The command works without an open workspace.

The configuration is shared across workspaces on the extension host and is not overwritten by extension updates. Existing shared configurations must be updated manually: move each repository's `runCommand` into an entry in its `apps` array. Existing workspace `.lokalyft.config.json` files are not used; copy their contents into the shared configuration if needed. If a workspace is open, it must be trusted before running setup.

Git and the chosen package managers must be installed and available on the extension host's PATH. Repository authentication must already be configured. Installing packages can execute scripts from the repositories; only run this command for repositories you trust.

Existing destination folders are not overwritten. If a command fails, setup stops and the Lokalyft output channel shows details. Previously cloned folders, including a partially cloned or installed repository, remain in place; remove or relocate them before retrying.

To change repository locations, edit `repositoryDirectory` or an individual repository's `directory` in the shared configuration. An individual `directory` overrides `repositoryDirectory` for that repository.

## Run configured apps

Run **Lokalyft: Run Apps** from the Command Palette. Lokalyft uses each repository's `directory` if set, otherwise it uses `repositoryDirectory/name`. Set one of these paths in the shared configuration for every repository with apps. Each repository must define an `apps` array; it may be empty for repositories without apps. Each app has a name unique within its repository and a `directory` relative to the repository root (`.` for the root). Its folder must exist within the repository, including after resolving symlinks. Lokalyft opens a separate terminal per app and runs `<packageManager> run <runCommand>` in that folder, using the repository's package manager. `runCommand` is a package script name (letters, numbers, underscores, dots, colons or hyphens, beginning with a letter, number or underscore); it defaults to `dev` when omitted. Run **Lokalyft: Stop Apps** to close the app terminals started by Lokalyft.

To pass arguments to an app's script, use a separate array, for example `"runCommand": "dev", "runArgs": ["--port", "5001"]`. Arguments must be nonempty and contain only letters, numbers, underscores, dots, forward slashes, colons, equals signs or hyphens. Lokalyft inserts npm's `--` separator automatically; do not include it in `runArgs`.

Select **Make Host** next to any configured app in the Actions view to choose which app's URL opens automatically. The selection is saved as `hostApp` in the shared configuration; the current host's row is highlighted. Select **Remove Host** to clear the selection. Existing shared configurations can also set `hostApp` to the case-sensitive `repository/app` name. Without a host app, apps still run but the browser does not open automatically. Lokalyft tracks loopback URLs (`localhost`, `127.x.x.x`, or `[::1]`) printed on a `Local:` startup line, as used by Vite and Next.js. Other URLs, including asset downloads, are ignored. Once all apps print their URLs, Lokalyft opens the host's URL directly in the browser.

URL detection requires VS Code terminal shell integration and a supported shell. If shell integration is unavailable, an app exits, the host is not configured, or a URL is not detected within 60 seconds, the apps can still be started but the browser will not open automatically.

## Packaging

Run `pnpm run vsix` to build the extension and create a `.vsix` file.

## Features

- Improved local development workflow
- Seamless integration with VS Code
- Customizable settings for local development
- Real-time feedback on local changes
- Automated local development tasks
- Enhanced debugging capabilities for local development
- Integrated terminal for local development tasks
- Support for multiple local development environments
- Easy switching between different local development environments
- Consistent local development experience across projects
- Seamless collaboration with team members during local development
- Enhanced productivity through streamlined local development processes
- Improved code quality through integrated linting and formatting tools
- Enhanced security through integrated security scanning tools
- Improved performance through optimized local development processes
- Enhanced developer experience through intuitive local development tools
- Seamless integration with popular development frameworks and libraries
- Enhanced support for containerized local development environments
- Improved support for cloud-based local development environments
- Enhanced support for hybrid local development environments
- Improved support for edge computing local development environments
- Enhanced support for serverless local development environments
- Improved support for microservices local development environments
- Enhanced support for event-driven local development environments
- Improved support for real-time local development environments
- Enhanced support for AI-driven local development environments