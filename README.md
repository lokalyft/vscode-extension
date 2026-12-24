# lokalyft README

lokalyft is a Visual Studio Code extension that provides enhanced local development capabilities.

## Clone and set up repositories

Run **Lokalyft: Open Configuration** from the Command Palette to open the shared configuration. On first use, Lokalyft copies the bundled example to its user storage. Edit and save it to configure your repositories:

```json
{
  "repositoryDirectory": "",
  "repositories": [
    {
      "name": "frontend",
      "mainBranch": "main",
      "url": "https://github.com/example/frontend.git",
      "packageManager": "pnpm",
      "directory": "",
      "runCommand": "dev"
    },
    {
      "name": "backend",
      "mainBranch": "master",
      "url": "git@github.com:example/backend.git",
      "packageManager": "npm",
      "directory": "",
      "runCommand": "start"
    }
  ]
}
```

`repositoryDirectory` is empty until a repository root is selected. Run **Lokalyft: Clone and Set Up Repositories** from the Command Palette and select the parent folder where repositories should be cloned. The selected path is saved to `repositoryDirectory` in the shared configuration. The command works without an open workspace. It clones each repository into a folder named `name`, switches to `mainBranch`, and runs the configured package manager's `install` command.

The configuration is shared across workspaces on the extension host and is not overwritten by extension updates. Existing workspace `.lokalyft.config.json` files are not used; copy their contents into the shared configuration if needed. If a workspace is open, it must be trusted before running setup.

Git and the chosen package managers must be installed and available on the extension host's PATH. Repository authentication must already be configured. Installing packages can execute scripts from the repositories; only run this command for repositories you trust.

Existing destination folders are not overwritten. If a command fails, setup stops and the Lokalyft output channel shows details. Previously cloned folders, including a partially cloned or installed repository, remain in place; remove or relocate them before retrying.

To change where all configured repositories are located, run **Lokalyft: Update Repository Root Folder** and select their new shared parent folder. This updates `repositoryDirectory` in the configuration; it does not move repositories.

To set or change one repository's folder independently, run **Lokalyft: Update Individual Repository Folder**, choose the repository, then choose its folder. This saves an absolute `directory` path on that repository. An individual `directory` overrides `repositoryDirectory` for that repository; leave it empty to use the shared root.

## Run configured apps

Run **Lokalyft: Run Apps** from the Command Palette. Lokalyft uses each repository's `directory` if set, otherwise it uses `repositoryDirectory/name`. If neither is configured for a repository, an error offers commands to select a shared root or an individual repository folder. The command opens a separate integrated terminal for each repository and runs `<packageManager> run <runCommand>`. Set `runCommand` to a package script name (letters, numbers, underscores, dots, colons or hyphens, beginning with a letter, number or underscore); it defaults to `dev` when omitted. All configured repository folders must already exist. Run **Lokalyft: Stop Apps** to close the app terminals started by Lokalyft.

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