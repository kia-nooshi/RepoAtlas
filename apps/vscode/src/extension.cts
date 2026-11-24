import vscode = require('vscode');

function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('repoatlas.showStatus', () =>
      vscode.window.showInformationMessage(
        'RepoAtlas is available. Workspace analysis is planned.',
      ),
    ),
  );
}

export = {activate};
