import browser from "webextension-polyfill";
import { canLoadLocalFileFromReader, isAuthorizedReaderDownload } from "./downloadPolicy.js";

// Rate limiting configuration
const RATE_LIMIT = {
  windowMs: 15 * 60 * 1000,
  max: 50
};

// Message rate limiting
const messageRateLimit = new Map();

const processedDownloads = new Set();
const examiningDownloads = new Set();
const manualDownloadIds = new Set();

// Function to generate random instance ID
function generateInstanceId() {
  return Math.random().toString(36).substring(2, 15);
}

function isSafeSupportedUrl(url) {
  try {
    const urlObj = new URL(url);
    return (urlObj.protocol === 'https:' || urlObj.protocol === 'file:') &&
           urlObj.pathname.length < 2048; // Prevent path traversal
  } catch {
    return false;
  }
}

function isEpubName(name) {
  return /\.epub$/i.test(name);
}

function isValidEpubUrl(url) {
  if (!isSafeSupportedUrl(url)) return false;
  try {
    return isEpubName(decodeURIComponent(new URL(url).pathname));
  } catch {
    return false;
  }
}

// Check rate limit
function checkRateLimit(senderId) {
  const now = Date.now();
  const userLimit = messageRateLimit.get(senderId) || { count: 0, resetTime: now + RATE_LIMIT.windowMs };
  
  if (now > userLimit.resetTime) {
    userLimit.count = 0;
    userLimit.resetTime = now + RATE_LIMIT.windowMs;
  }
  
  if (userLimit.count >= RATE_LIMIT.max) {
    return false;
  }
  
  userLimit.count++;
  messageRateLimit.set(senderId, userLimit);
  return true;
}

// Function to open or focus the reader tab
async function openReaderTab(epubUrl = null, options = {}) {
  try {
    const allowSafeNonEpubUrl = options.allowSafeNonEpubUrl === true;

    if (epubUrl && !(isValidEpubUrl(epubUrl) || (allowSafeNonEpubUrl && isSafeSupportedUrl(epubUrl)))) {
      throw new Error('Invalid EPUB file URL');
    }

    const readerURL = browser.runtime.getURL("reader.html");
    const instanceId = generateInstanceId();
    const finalURL = new URL(readerURL);
    finalURL.searchParams.set('instance', instanceId);
    if (epubUrl) finalURL.searchParams.set('file', epubUrl);
    if (options.interceptedHttps) finalURL.searchParams.set('source', 'https-intercept');

    // Always create a new tab with a unique instance ID
    return await browser.tabs.create({ url: finalURL.href });
  } catch (error) {
    console.error('Error opening reader tab:', error);
    browser.runtime.sendMessage({
      type: 'SHOW_NOTIFICATION',
      notification: {
        type: 'error',
        message: 'Failed to open reader'
      }
    }).catch(console.error);
    throw error;
  }
}

// Handle extension installation
browser.runtime.onInstalled.addListener((details) => {
  console.log("Extension installed:", details);
});

// Listen for browser action (toolbar icon) clicks
browser.action.onClicked.addListener((tab) => {
  openReaderTab().catch((error) => {
    console.error('Error handling browser action click:', error);
  });
});

// A short-lived exception prevents the browser's own download request from
// immediately being intercepted by the reader again. The extension ID check
// handles browsers that report byExtensionId; the URL token is a fallback.
const allowedDownloads = new Map();
const ALLOW_DOWNLOAD_TTL_MS = 120_000;

function consumeAllowedDownload(downloadItem) {
  const url = downloadItem.url;
  const token = allowedDownloads.get(url);
  if (token) allowedDownloads.delete(url);
  // A download created by this extension is always an intentional handoff.
  return downloadItem.byExtensionId === browser.runtime.id ||
    (token !== undefined && token > Date.now());
}

async function handlePotentialEpubDownload(downloadItem) {
  if (!downloadItem || processedDownloads.has(downloadItem.id) ||
      manualDownloadIds.has(downloadItem.id) ||
      examiningDownloads.has(downloadItem.id)) {
    return;
  }

  examiningDownloads.add(downloadItem.id);
  try {
    const urlObj = new URL(downloadItem.url);
    const isFileEpub = urlObj.protocol === 'file:' && isValidEpubUrl(downloadItem.url);

    if (isFileEpub) {
      // Firefox extension pages cannot fetch file:// URLs (Bugzilla 2085199).
      // Never cancel a local file when the reader cannot load it.
      const canReadFile = await canLoadLocalFileFromReader(
        browser.runtime.getURL('reader.html'), browser.extension
      );
      if (!canReadFile) return;
      processedDownloads.add(downloadItem.id);
      // If tab creation fails, leave the user's original download intact.
      await openReaderTab(downloadItem.url, { allowSafeNonEpubUrl: true });
      await browser.downloads.cancel(downloadItem.id);
      await browser.downloads.erase({ id: downloadItem.id });
      return;
    }

    if (urlObj.protocol !== 'https:') {
      return;
    }

    if (consumeAllowedDownload(downloadItem)) {
      manualDownloadIds.add(downloadItem.id);
      return;
    }

    // Classify before the first await. An initially opaque download must not
    // block a concurrent onChanged event that supplies its filename or MIME.
    if (!isEpubName(downloadItem.filename) && !isValidEpubUrl(downloadItem.url) &&
        downloadItem.mime?.toLowerCase() !== 'application/epub+zip') return;
    const settings = await browser.storage.local.get('interceptDownloads');
    if (settings.interceptDownloads !== true) return;

    processedDownloads.add(downloadItem.id);
    const tab = await openReaderTab(downloadItem.url, { allowSafeNonEpubUrl: true, interceptedHttps: true });
    // Even a pause can permanently interrupt a non-resumable download.
    // Leave it alone until this particular reader has a working copy.
    readerDownloads.set(tab.id, downloadItem.id);
  } catch (error) {
    console.error('Error processing potential EPUB download:', error);
  } finally {
    examiningDownloads.delete(downloadItem.id);
  }
}

const readerDownloads = new Map();
browser.tabs.onRemoved.addListener(tabId => readerDownloads.delete(tabId));

async function finishInterception(tabId, url) {
  const id = readerDownloads.get(tabId);
  if (id === undefined) return;
  readerDownloads.delete(tabId);
  let [item] = await browser.downloads.search({ id });
  if (item?.url !== url) return;
  if (item.state === 'in_progress' && !item.paused) {
    await browser.downloads.cancel(id);
    [item] = await browser.downloads.search({ id });
    if (item?.state === 'interrupted') await browser.downloads.erase({ id });
  }
  // Fast transfers may have reached disk before the book opened.
  if (item?.state === 'complete' && item.exists) return id;
}

// Intercept downloads with toggle support
browser.downloads.onCreated.addListener(async (downloadItem) => {
  await handlePotentialEpubDownload(downloadItem);
});

browser.downloads.onChanged.addListener(async (delta) => {
  if (manualDownloadIds.has(delta.id)) {
    if (delta.state?.current === 'complete' || delta.state?.current === 'interrupted') {
      manualDownloadIds.delete(delta.id);
    }
    return;
  }
  if (processedDownloads.has(delta.id)) {
    if (delta.state?.current === 'complete' || delta.state?.current === 'interrupted') {
      processedDownloads.delete(delta.id);
    }
    return;
  }

  const hasRelevantChange = Boolean(delta.filename || delta.mime || delta.finalUrl || delta.state);
  if (!hasRelevantChange) {
    return;
  }

  try {
    const [downloadItem] = await browser.downloads.search({ id: delta.id });
    if (!downloadItem) {
      return;
    }

    if (downloadItem.state === 'interrupted' || downloadItem.state === 'complete') {
      return;
    }

    await handlePotentialEpubDownload(downloadItem);
  } catch (error) {
    console.error('Error handling download change:', error);
  }
});

// Clean up download IDs after the browser removes the item.
browser.downloads.onErased.addListener((downloadId) => {
  processedDownloads.delete(downloadId);
  manualDownloadIds.delete(downloadId);
});

// Handle protocol registration
browser.runtime.onMessage.addListener((message, sender) => {
  // Return a promise for proper async handling
  return new Promise((resolve, reject) => {
    // Check rate limit
    if (!checkRateLimit(sender.id)) {
      reject(new Error('Rate limit exceeded'));
      return;
    }

    if (message.type === 'OPEN_READER' && message.epubUrl) {
      openReaderTab(message.epubUrl)
        .then(() => resolve({ success: true }))
        .catch(() => {
          console.error('Error handling message');
          reject(new Error('Failed to open reader'));
        });
    } else if (message.type === 'EPUB_DRAGSTART') {
      // Tell content script it's okay to handle this drag
      resolve({ shouldHandle: isValidEpubUrl(message.url) });
    } else if (message.type === 'EPUB_DROP') {
      if (isValidEpubUrl(message.url)) {
        openReaderTab(message.url)
          .then(() => resolve({ success: true }))
          .catch(() => {
            console.error('Error handling message');
            reject(new Error('Failed to open reader'));
          });
      } else {
        reject(new Error('Invalid EPUB URL'));
      }
    } else if (message.type === 'ALLOW_DOWNLOAD' || message.type === 'PREVIEW_OPENED') {
      // Only an actual reader page may download its own original source URL.
      // Many EPUB downloads use opaque /download/<id> endpoints without .epub.
      if (!isAuthorizedReaderDownload({
        sender,
        url: message.url,
        extensionId: browser.runtime.id,
        readerUrl: browser.runtime.getURL('reader.html'),
      })) {
        reject(new Error('Unauthorized EPUB download request'));
        return;
      }
      if (message.type === 'PREVIEW_OPENED') {
        resolve(finishInterception(sender.tab?.id, message.url));
        return;
      }
      const now = Date.now();
      for (const [url, expiry] of allowedDownloads) {
        if (expiry <= now) allowedDownloads.delete(url);
      }
      allowedDownloads.set(message.url, now + ALLOW_DOWNLOAD_TTL_MS);
      browser.downloads.download({ url: message.url })
        .then((id) => {
          manualDownloadIds.add(id);
          resolve({ success: true, downloadId: id });
        })
        .catch((err) => {
          console.error('Browser download request failed:', err);
          allowedDownloads.delete(message.url);
          reject(new Error('Browser could not start download: ' + err.message));
        });
    } else {
      resolve({ success: false, error: 'Invalid message type' });
    }
  });
});
