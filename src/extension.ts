import * as vscode from 'vscode';

interface ProjectStyle {
    name: string;
    backgroundColor: string;
    foregroundColor: string;
    icon?: string;
}

const ACTIVE_PROJECT_BACKGROUND = 'multiActiveProject.activeProjectBackground';

const MANAGED_COLOR_KEYS = [
    'statusBar.background',
    'statusBar.foreground',
    'statusBar.noFolderBackground',
    'statusBar.border',
    'titleBar.activeBackground',
    'titleBar.activeForeground',
    'titleBar.inactiveBackground',
    'titleBar.inactiveForeground',
    'titleBar.border',
    'editorGroupHeader.tabsBackground',
    'tabs.activeBackground',
    'tabs.inactiveBackground',
    'tabs.activeForeground',
    'tabs.inactiveForeground',
    ACTIVE_PROJECT_BACKGROUND
] as const;

let statusBarItem: vscode.StatusBarItem;
let lastSyncedKey: string | undefined;

export function activate(context: vscode.ExtensionContext): void {
    statusBarItem = vscode.window.createStatusBarItem(
        vscode.StatusBarAlignment.Left,
        10000
    );

    statusBarItem.name = 'Active Project';
    statusBarItem.command = 'activeLaravelProject.showCurrentProject';

    context.subscriptions.push(statusBarItem);

    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(() => {
            updateActiveProject();
        })
    );

    context.subscriptions.push(
        vscode.window.tabGroups.onDidChangeTabs(() => {
            updateActiveProject();
        })
    );

    context.subscriptions.push(
        vscode.workspace.onDidChangeWorkspaceFolders(() => {
            updateActiveProject();
        })
    );

    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('activeLaravelProject')) {
                updateActiveProject();
            }
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(
            'activeLaravelProject.showCurrentProject',
            () => {
                showCurrentProject();
            }
        )
    );

    updateActiveProject();
}

function getActiveEditor(): vscode.TextEditor | undefined {
    if (vscode.window.activeTextEditor) {
        return vscode.window.activeTextEditor;
    }

    const visibleEditors = vscode.window.visibleTextEditors;

    if (visibleEditors.length > 0) {
        return visibleEditors[visibleEditors.length - 1];
    }

    return undefined;
}

function updateActiveProject(): void {
    const editor = getActiveEditor();

    if (!editor) {
        void showNoProject();
        return;
    }

    const documentUri = editor.document.uri;

    if (documentUri.scheme !== 'file') {
        void showNoProject();
        return;
    }

    const workspaceFolder =
        vscode.workspace.getWorkspaceFolder(documentUri);

    if (!workspaceFolder) {
        void showNoProject();
        return;
    }

    const folderName = getLastPathPart(workspaceFolder.uri.fsPath);
    const project = getProjectStyle(folderName, workspaceFolder.name);

    if (!project) {
        void showUnknownProject(workspaceFolder.name);
        return;
    }

    const icon = project.icon ? `$(${project.icon}) ` : '';

    statusBarItem.text = `${icon}${project.name} `;
    statusBarItem.tooltip = new vscode.MarkdownString(
        [
            `### Active Project: ${project.name}`,
            '',
            `**Carpeta:** \`${folderName}\``,
            '',
            `**Archivo:** \`${editor.document.fileName}\``,
            '',
            'Click to see the project information.'
        ].join('\n')
    );

    void applyProjectColors(project, workspaceFolder.name);
    statusBarItem.show();
}

function getConfiguredProjects(): Record<string, ProjectStyle> {
    const merged: Record<string, ProjectStyle> = {};

    const workspaceProjects = vscode.workspace
        .getConfiguration('activeLaravelProject')
        .get<Record<string, ProjectStyle>>('projects', {});

    Object.assign(merged, workspaceProjects);

    for (const folder of vscode.workspace.workspaceFolders ?? []) {
        const folderProjects = vscode.workspace
            .getConfiguration('activeLaravelProject', folder)
            .get<Record<string, ProjectStyle>>('projects', {});

        Object.assign(merged, folderProjects);
    }

    return merged;
}

function getProjectStyle(
    folderName: string,
    workspaceName: string
): ProjectStyle | undefined {
    const projects = getConfiguredProjects();

    return (
        projects[folderName] ??
        projects[workspaceName] ??
        findProjectIgnoringCase(projects, folderName) ??
        findProjectIgnoringCase(projects, workspaceName)
    );
}

function findProjectIgnoringCase(
    projects: Record<string, ProjectStyle>,
    name: string
): ProjectStyle | undefined {
    const normalizedName = name.toLowerCase();

    const matchingKey = Object.keys(projects).find(
        key => key.toLowerCase() === normalizedName
    );

    return matchingKey ? projects[matchingKey] : undefined;
}

function isCssColor(color: string): boolean {
    return (
        /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/.test(color) ||
        /^rgba?\(/i.test(color) ||
        /^hsla?\(/i.test(color)
    );
}

async function applyProjectColors(
    project: ProjectStyle,
    workspaceName: string
): Promise<void> {
    const syncKey = `${workspaceName}:${project.backgroundColor}:${project.foregroundColor}`;

    if (lastSyncedKey === syncKey) {
        return;
    }

    if (isCssColor(project.backgroundColor) && isCssColor(project.foregroundColor)) {
        await syncIdeColors({
            backgroundColor: project.backgroundColor,
            foregroundColor: project.foregroundColor
        });

        statusBarItem.backgroundColor = undefined;
        statusBarItem.color = project.foregroundColor;
        lastSyncedKey = syncKey;
        return;
    }

    await clearIdeColors();
    lastSyncedKey = undefined;

    if (isCssColor(project.backgroundColor)) {
        statusBarItem.backgroundColor = new vscode.ThemeColor(
            ACTIVE_PROJECT_BACKGROUND
        );
        await syncIdeBackgroundOnly(project.backgroundColor);
    } else {
        statusBarItem.backgroundColor = new vscode.ThemeColor(
            project.backgroundColor
        );
    }

    statusBarItem.color = isCssColor(project.foregroundColor)
        ? project.foregroundColor
        : new vscode.ThemeColor(project.foregroundColor);
}

async function syncIdeBackgroundOnly(backgroundColor: string): Promise<void> {
    const config = vscode.workspace.getConfiguration('workbench');
    const customizations = {
        ...config.get<Record<string, string>>('colorCustomizations')
    };

    customizations[ACTIVE_PROJECT_BACKGROUND] = backgroundColor;

    await config.update(
        'colorCustomizations',
        customizations,
        vscode.ConfigurationTarget.Workspace
    );
}

async function syncIdeColors(colors: {
    backgroundColor: string;
    foregroundColor: string;
}): Promise<void> {
    await ensureCustomTitleBar();

    const config = vscode.workspace.getConfiguration('workbench');
    const customizations = {
        ...config.get<Record<string, string>>('colorCustomizations')
    };

    customizations['statusBar.background'] = colors.backgroundColor;
    customizations['statusBar.noFolderBackground'] = colors.backgroundColor;
    customizations['statusBar.foreground'] = colors.foregroundColor;
    customizations['statusBar.border'] = colors.backgroundColor;
    customizations['titleBar.activeBackground'] = colors.backgroundColor;
    customizations['titleBar.inactiveBackground'] = colors.backgroundColor;
    customizations['titleBar.activeForeground'] = colors.foregroundColor;
    customizations['titleBar.inactiveForeground'] = colors.foregroundColor;
    customizations['titleBar.border'] = colors.backgroundColor;
    customizations['editorGroupHeader.tabsBackground'] = colors.backgroundColor;
    customizations['tabs.activeBackground'] = colors.backgroundColor;
    customizations['tabs.inactiveBackground'] = colors.backgroundColor;
    customizations['tabs.activeForeground'] = colors.foregroundColor;
    customizations['tabs.inactiveForeground'] = colors.foregroundColor;
    customizations[ACTIVE_PROJECT_BACKGROUND] = colors.backgroundColor;

    await config.update(
        'colorCustomizations',
        customizations,
        vscode.ConfigurationTarget.Workspace
    );
}

async function ensureCustomTitleBar(): Promise<void> {
    const config = vscode.workspace.getConfiguration('window');

    if (config.get<string>('titleBarStyle') === 'custom') {
        return;
    }

    await config.update(
        'titleBarStyle',
        'custom',
        vscode.ConfigurationTarget.Workspace
    );
}

async function clearIdeColors(): Promise<void> {
    const config = vscode.workspace.getConfiguration('workbench');
    const customizations = {
        ...config.get<Record<string, string>>('colorCustomizations')
    };

    let changed = false;

    for (const key of MANAGED_COLOR_KEYS) {
        if (key in customizations) {
            delete customizations[key];
            changed = true;
        }
    }

    if (!changed) {
        return;
    }

    await config.update(
        'colorCustomizations',
        customizations,
        vscode.ConfigurationTarget.Workspace
    );
}

async function showNoProject(): Promise<void> {
    await clearIdeColors();
    lastSyncedKey = undefined;

    statusBarItem.text = '$(folder) NO PROJECT';
    statusBarItem.tooltip = 'The active file does not belong to any project.';
    statusBarItem.backgroundColor = new vscode.ThemeColor(
        'statusBarItem.warningBackground'
    );
    statusBarItem.color = undefined;
    statusBarItem.show();
}

async function showUnknownProject(folderName: string): Promise<void> {
    await clearIdeColors();
    lastSyncedKey = undefined;

    statusBarItem.text = `$(question) ${folderName.toUpperCase()}`;
    statusBarItem.tooltip =
        `La carpeta "${folderName}" no está configurada. Añádela en \`activeLaravelProject.projects\`.`;

    statusBarItem.backgroundColor = new vscode.ThemeColor(
        'statusBarItem.warningBackground'
    );

    statusBarItem.color = undefined;
    statusBarItem.show();
}

function showCurrentProject(): void {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
        vscode.window.showInformationMessage(
            'No hay ningún archivo activo.'
        );
        return;
    }

    const workspaceFolder = vscode.workspace.getWorkspaceFolder(
        editor.document.uri
    );

    if (!workspaceFolder) {
        vscode.window.showInformationMessage(
            'El archivo no pertenece a ninguna carpeta del workspace.'
        );
        return;
    }

    const folderName = getLastPathPart(workspaceFolder.uri.fsPath);
    const project = getProjectStyle(folderName, workspaceFolder.name);

    if (project) {
        vscode.window.showInformationMessage(
            `Active Project: ${project.name} — Folder: ${workspaceFolder.name}`
        );
        return;
    }

    vscode.window.showInformationMessage(
        `Carpeta activa: ${workspaceFolder.name} — No configurada en activeLaravelProject.projects`
    );
}

function getLastPathPart(path: string): string {
    return path
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .pop() ?? path;
}

export async function deactivate(): Promise<void> {
    await clearIdeColors();
    statusBarItem?.dispose();
}
