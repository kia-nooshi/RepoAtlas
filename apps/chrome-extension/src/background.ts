import {parseGitHubPage} from './github-page.ts';
import {pageRequest} from './messages.ts';
import {loadSettings, readSettings, settingsKey} from './settings.ts';

function restrictStorage() {
  return chrome.storage.local.setAccessLevel({accessLevel: 'TRUSTED_CONTEXTS'});
}

chrome.runtime.onInstalled.addListener(() => {
  void restrictStorage().catch((error: unknown) =>
    console.error('RepoAtlas could not restrict settings access.', error),
  );
});

chrome.runtime.onMessage.addListener(
  (
    message: unknown,
    sender,
    reply: (result: {enabled?: boolean; opened?: boolean}) => void,
  ) => {
    const request = pageRequest(message);
    const tabId = sender.tab?.id;
    if (
      !request ||
      sender.id !== chrome.runtime.id ||
      sender.frameId !== 0 ||
      tabId === undefined ||
      !sender.url?.startsWith('https://github.com/')
    )
      return;
    if (request === 'pageSettings') {
      void loadSettings().then(
        ({pageControl}) => reply({enabled: pageControl}),
        () => reply({enabled: false}),
      );
      return true;
    }
    if (!parseGitHubPage(sender.url)) return;
    // Call open in the user-gesture handler, before any asynchronous work.
    void chrome.sidePanel.open({tabId}).then(
      () => reply({opened: true}),
      () => reply({opened: false}),
    );
    return true;
  },
);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[settingsKey]) return;
  const {pageControl} = readSettings(changes[settingsKey].newValue);
  void chrome.tabs
    .query({url: 'https://github.com/*'})
    .then((tabs) =>
      Promise.allSettled(
        tabs.flatMap(({id}) =>
          id === undefined
            ? []
            : [
                chrome.tabs.sendMessage(id, {
                  type: 'updatePageSettings',
                  enabled: pageControl,
                }),
              ],
        ),
      ),
    )
    .catch((error: unknown) =>
      console.error(
        'RepoAtlas could not refresh the GitHub page control.',
        error,
      ),
    );
});
