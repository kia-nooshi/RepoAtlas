import {parseGitHubPage} from './github-page.ts';

let enabled = false;
let observedUrl = '';
let shown = false;
let control: HTMLButtonElement | undefined;
let observerPending = false;

function update() {
  observerPending = false;
  const url = location.href;
  const changed = observedUrl !== url;
  observedUrl = url;
  const privateFlag = document.querySelector<HTMLMetaElement>(
    'meta[name="octolytics-dimension-repository_public"]',
  );
  const page =
    enabled && privateFlag?.content !== 'false' && parseGitHubPage(url);
  if (!page) {
    control?.remove();
    shown = false;
    return;
  }
  if (!control) {
    control = document.createElement('button');
    control.id = 'repoatlas-public-control';
    control.type = 'button';
    control.textContent = 'RepoAtlas';
    control.addEventListener('click', (event) => {
      if (!event.isTrusted || !enabled || !control) return;
      void chrome.runtime.sendMessage({type: 'openPanel'}).then(
        (result) => {
          if (!result?.opened && control)
            control.textContent = 'Open RepoAtlas from toolbar';
        },
        () => {
          if (control) control.textContent = 'Open RepoAtlas from toolbar';
        },
      );
    });
  }
  if (changed || !shown) {
    const label = 'Open RepoAtlas for ' + page.owner + '/' + page.name;
    control.title = label;
    control.setAttribute('aria-label', label);
    control.textContent = 'RepoAtlas';
    shown = true;
  }
  if (!control.isConnected && document.body) document.body.append(control);
}

function schedule() {
  if (observerPending) return;
  observerPending = true;
  requestAnimationFrame(update);
}

const observer = new MutationObserver(() => {
  if (observedUrl !== location.href || (shown && !control?.isConnected))
    schedule();
});
observer.observe(document.documentElement, {childList: true, subtree: true});
window.addEventListener('popstate', schedule);
document.addEventListener('turbo:load', schedule);
document.addEventListener('visibilitychange', schedule);

chrome.runtime.onMessage.addListener((message: unknown, sender) => {
  if (
    sender.id !== chrome.runtime.id ||
    !message ||
    typeof message !== 'object' ||
    !('type' in message) ||
    message.type !== 'updatePageSettings' ||
    !('enabled' in message) ||
    typeof message.enabled !== 'boolean'
  )
    return;
  enabled = message.enabled;
  schedule();
});
void chrome.runtime.sendMessage({type: 'pageSettings'}).then(
  (result) => {
    enabled = result?.enabled === true;
    schedule();
  },
  () => {
    enabled = false;
  },
);
