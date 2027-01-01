# Lokalyft README

Lokalyft is a Visual Studio Code extension that provides enhanced local development capabilities.

## Activity Bar

Open **Lokalyft** in the Activity Bar to see tiles for **Repositories**, **App Services**, **Code Checks**, and **Dependency Audit**. Each tile summarizes its section: Repositories shows the cloned count and any pending count (its view lists them, hiding the pending panel when there are none); App Services shows app, running, and log error/warning counts and the host app; Code Checks shows the last run's scores, issue counts, app, and time; Dependency Audit shows severity counts, the audited app, package manager, and time. Select a tile to open its view; select **Back** to return to the main view. The App Services tile has a **Run All** icon when no apps are running and a **Stop All** icon when any are running. Use **Configure Host** or **Change Host** there for quick access. The open view is remembered when the sidebar refreshes.

The sidebar uses Lokalyft's indigo and violet accents while adapting to VS Code's light, dark, and high-contrast themes.

In **App Services**, use **Search apps** to filter by app or repository name; matching groups expand while you search, and **Run All / Stop All** still apply to all apps. Apps are grouped by repository. A repository with one app appears as a single row; its checkbox controls both the repository and app. Select other repository headings to expand or collapse their apps, or use the **Collapse All / Expand All** icon to change all expandable repository groups at once. Run or stop all configured apps, or control each app individually and open its terminal. Pending repositories offer a **Clone to Run** action that clones all pending repositories.

Use the checkbox beside a repository or app to enable or disable it; newly added repositories and apps are enabled by default. Checking or unchecking a repository applies to all its apps. Its checkbox shows a mixed state when only some apps are enabled; enabled apps can still run. Disabling stops affected app terminals and blocks both individual starts and Run All. These settings are shared in the configuration as optional boolean `enabled` fields; omitted fields default to enabled. They do not prevent cloning. Disabling the host app prevents automatic browser launch until it is enabled again.

Run All starts enabled apps that are not already running; pending repositories must be cloned first. Select **Rerun** on a running app to stop its scripts, close its terminals, and start it again with its saved settings. Rerun requires shell integration to confirm that running scripts have stopped; without it, stop the app before starting it again. Running status follows the extension's app terminals. If shell integration is unavailable, the extension cannot detect when an app command exits.

Each app's action row shows its error and warning counts (`--` until output is captured). Select them to expand or collapse the app's **Log Analysis** bar; apps start collapsed, and your choice is remembered. The bar counts error and warning lines printed since the app last started and updates automatically (at most about once a second). While the app is running, select **Refresh Logs** to refresh immediately, and expand **View log report** for severity counts and recent issues, listed from Critical to Low (oldest first within each level). Classification is case-insensitive and keyword-based: critical/fatal/panic/emergency are Critical, error/exception/failed/failure are High, and warnings are Medium. Low requires an explicit marker such as `LOW:`, `[low]`, `severity=low`, or `low severity`; other output is treated as Info, which is hidden from the report and not counted as an issue. Higher matching severities take precedence, and zero-error or zero-warning phrases are ignored. Output from additional scripts is included. Counts cover captured output; the latest 100 issue lines are kept for viewing. Results are held in memory until the app restarts or the extension reloads, and long lines are truncated. Log capture requires terminal shell integration; the bar says when output could not be captured.

Each issue shows the elapsed time since capture, updated every minute; capture time may differ from the event time. The report also shows the file and line when the same output line contains a recognizable location such as `src/app.ts:42:5` or `src/app.ts(42,5)`; otherwise they are unavailable.

The separate **Code Checks** view runs TypeScript, ESLint, and Prettier on demand for a selected enabled app, including when its folder is not open in VS Code. Select an app in the Code Checks view and choose **Run Checks**. If a workspace is open it must be trusted. Lokalyft looks for each tool in `node_modules/.bin` in the app folder and its parents up to the repository root. If not found, it uses the extension's bundled version, marked as bundled in the results; it does not install tools into the app. Results may differ from the app's own tools, and its configuration, plugins, and TypeScript dependencies must still be available and compatible. TypeScript requires `tsconfig.json` in the app folder and runs `tsc --noEmit --pretty false` against that project and its project references. Referenced projects may require built declaration outputs for cross-project type checking. ESLint checks the app folder using the project's ESLint configuration. Prettier checks the app folder using its configuration and ignore rules without changing files. A missing TypeScript configuration is reported as skipped; tool configuration errors are reported in the output channel. Checks execute project tools and configuration, so only run them in trusted projects.

Lokalyft runs the tools directly, parses TypeScript text, ESLint JSON, and Prettier's list of unformatted files, and publishes the results to Problems; output appears in the Lokalyft output channel. Prettier reports each file at its first line, not the exact location of the formatting issue. Bundled tools require `node` on PATH on all platforms; on Windows, local checks require it too. The section shows the latest check statuses and all issues from the last run only, listing repeats of the same location, source, code and message once. VS Code's Problems panel shows all diagnostics and is shared with editor and extension diagnostics, so an issue can appear there more than once. Results depend on the tool's output format; check failures are also reported in the output channel.

Code Check results are grouped by file; files with only a Prettier formatting warning are listed together. Use **All**, **Errors**, or **Warnings** to filter the results. Checks never modify files.

Score cards show type-coverage's typed-identifier percentage (using the bundled TypeScript compiler), ESLint's percentage of checked files without errors or warnings, and Prettier's percentage of checked files already formatted. Referenced TypeScript projects are measured together, counting shared files once. Scores are unavailable if measurement fails or no items are checked. Differences are percentage points versus the previous run of the same app in this extension session, when both measurements are available. Prettier performs an additional read-only debug check to count checked files.

**Dependency Audit** runs `npm audit --json` or `pnpm audit --json` in the selected enabled app's folder, according to its repository's configured package manager. The package manager must be on the extension host's PATH and the project must support auditing. If a workspace is open it must be trusted. The audit sends dependency information to the configured registry. The latest report is held in memory until another audit or extension reload. The vulnerability cards show the information available from the report, including severity, affected packages, advisory identifiers, dependency paths or installed locations, and remediation; use the severity filters to narrow the list. CVEs are preferred, followed by GHSA identifiers or advisory URLs when provided. The shortest path is shown first; expand the toggle to see additional paths. npm counts affected packages, while pnpm counts advisories. Audit errors are displayed and logged rather than reported as clean results.

Select a severity count in an app's report to show or hide its recent logs. The Error and Warning counts also toggle Critical/High and Medium logs, respectively; selecting one while the report is collapsed opens it and shows those logs. Counts cover the whole run, but a filter is disabled when none of the latest 100 retained issues matches it.

Select either repository panel heading to collapse or expand its list of cloned or pending repositories. Each repository group in App Services, including those with one app, can be collapsed. Panel and repository expansion states are remembered when the sidebar refreshes. The pending list also offers an action to clone all pending repositories.

Use the gear menu in the Actions view title to add, find, or clone repositories, or open or download the configuration. **Download Configuration** saves a copy of the saved shared configuration to a location you choose; save any unsaved changes first.

Choose **Import Configuration** in the gear menu or setup screen to select a JSON file. The file picker starts in your home folder. Lokalyft validates the file and opens it for review before asking to replace the shared configuration. Missing or invalid repository root and repository folder paths are listed and removed during import. Repositories without a valid local folder are marked pending cloning; clone them or find existing local repositories before running apps. App-relative directories are retained. Stop running apps and save configuration edits first; review scripts before running them.

When the shared configuration is empty, the sidebar shows a setup welcome screen. Add a repository, open the configuration, or skip to the Actions panel. The Actions panel appears automatically once a valid configuration is saved. Invalid configurations show an error and a link to open the configuration.

## Clone and set up repositories

Run **Lokalyft: Add Repository** from the Command Palette or sidebar and enter a remote Git URL. The folder name is derived from the URL; canceling leaves the configuration unchanged. This command only updates configuration. New entries have `pendingDiscovery: true` and no branch or package manager until cloning. Use **Clone and Set Up Repositories** to clone the remote's default branch, discover the package manager and apps, and install dependencies.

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

Select **Edit Run** beside an app to change its package script and space-separated arguments in separate fields. Saving requires the app folder and its `package.json` to be available, with the named script defined. Leave the arguments field empty to clear them; cancel or close the editor to leave the configuration unchanged. Restart a running app to apply changes. Cloning a pending repository rediscovers its apps and replaces their settings.

An app can also have multiple additional package scripts and arguments. In **Edit Run**, use **Add script** and **Remove script** to manage the list, and choose a run mode for each script. Lokalyft starts the app command first without waiting for it to finish or become ready. If shell integration is unavailable for the app terminal, Lokalyft sends the app command first but cannot confirm when it starts. **Concurrently** starts a script independently in its own terminal after the app starts. **Sequentially alongside the previous script** waits for the immediately preceding script to exit successfully, whether that script is concurrent or sequential; the first additional script waits for the app. A sequential script runs in the preceding script's terminal. If a script fails, runs indefinitely, or has an unknown exit status, its sequential successors do not start, but concurrent scripts remain independent. Shell integration is required to detect successful completion; if unavailable, the initial command still runs but its sequential successors do not start. Lokalyft reports these errors. Stop the app to close all its terminals. The app remains running while any of its terminals is running.

For example, add `"additionalCommands": [{ "command": "build", "args": [], "mode": "concurrent" }, { "command": "watch:css", "args": [], "mode": "parallel-sequential" }]` to build alongside the app, then start the watcher after the build succeeds. The script and argument restrictions above apply to each additional command; its `mode` is `parallel-sequential` or `concurrent` and defaults to `parallel-sequential`. Existing `parallel-sequential` settings now follow the immediately preceding script rather than a separate shared chain. Legacy `sequential` settings, including an app-level `additionalMode` or `additionalCommand`, use the same preceding-script behavior. App-level `additionalMode` still applies to entries without their own mode; saving in **Edit Run** converts old settings to per-script modes. Do not specify both `additionalCommand` and `additionalCommands` on the same app.

Select **Set Host** in App Services to choose an enabled app whose URL opens automatically, or select **Remove host selection** to clear it. Once a host is configured, the button changes to **Change Host**. Pending repositories must be cloned before their apps can be selected. The selection is saved as `hostApp` in the shared configuration; the current host's row is highlighted and labeled. Existing shared configurations can also set `hostApp` to the case-sensitive `repository/app` name. Without a host app, apps still run but the browser does not open automatically. Lokalyft tracks loopback URLs (`localhost`, `127.x.x.x`, or `[::1]`) printed on a `Local:` startup line, as used by Vite and Next.js. Other URLs, including asset downloads, are ignored. Once all apps print their URLs, Lokalyft opens the host's URL directly in the browser.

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