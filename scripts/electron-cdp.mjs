import { writeFile } from "node:fs/promises";

const [portText, action, outputPath] = process.argv.slice(2);
const port = Number(portText);
if (!Number.isInteger(port) || !action) throw new Error("Usage: node electron-cdp.mjs <port> <action> [screenshot-path]");

const deadline = Date.now() + 30000;
let target = null;
while (!target && Date.now() < deadline) {
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
  target = targets.find((item) => item.type === "page" && item.webSocketDebuggerUrl && ((action.startsWith("files-") || action.startsWith("capture-files")) ? item.url.includes("window=file-manager") : !item.url.includes("window=file-manager"))) ?? null;
  if (!target) await new Promise((resolve) => setTimeout(resolve, 250));
}
if (!target) throw new Error("ATLAS Shell renderer target was not found.");

const expression = action === "diagnostics"
  ? "window.atlasShell.getDiagnostics()"
  : action === "ui-p0"
    ? `(async () => {
        const snapshot = await window.atlasShell.getSnapshot();
        const shellButton = document.querySelector('.dock__item--shell-system');
        shellButton?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 460, clientY: 620 }));
        await new Promise(resolve => setTimeout(resolve, 100));
        const shellMenuLabels = Array.from(document.querySelectorAll('.context-menu button')).map(item => item.textContent?.trim());
        if (!document.querySelector('.background-panel')) document.querySelector('button[aria-label="System Activity"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 5000));
        return {
          shellIdentity: snapshot.shellApplication,
          shellEntryCount: document.querySelectorAll('.dock__item--shell-system').length,
          permanentShellControl: Boolean(document.querySelector('button[aria-label="Open ATLAS Shell controls"]')),
          backgroundButtonCount: document.querySelectorAll('button[aria-label="System Activity"]').length,
          backgroundPanelOpen: Boolean(document.querySelector('.background-panel')),
          backgroundRows: document.querySelectorAll('.background-row').length,
          backgroundError: document.querySelector('.background-error')?.textContent?.trim() ?? null,
          shellMenuLabels
        };
      })()`
  : action === "broken-icon"
    ? `(async () => {
        if (!document.querySelector('.background-panel')) document.querySelector('button[aria-label="System Activity"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 5000));
        const image = document.querySelector('.background-row img');
        if (image) image.src = 'data:image/png;base64,broken';
        await new Promise(resolve => setTimeout(resolve, 300));
        return {
          panelOpen: Boolean(document.querySelector('.background-panel')),
          rows: document.querySelectorAll('.background-row').length,
          fallbackIcons: document.querySelectorAll('.background-row .application-icon--fallback').length
        };
      })()`
  : action === "shell-click"
    ? `(async () => {
        if (!document.querySelector('.background-panel')) document.querySelector('button[aria-label="System Activity"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 150));
        document.querySelector('.dock__item--shell-system')?.click();
        await new Promise(resolve => setTimeout(resolve, 300));
        return { panelOpen: Boolean(document.querySelector('.background-panel')), shellEntries: document.querySelectorAll('.dock__item--shell-system').length };
      })()`
  : action === "ui-v2"
    ? `(async () => {
        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 500));
        const firstPageNames = Array.from(document.querySelectorAll('.desktop-page[aria-hidden="false"] .desktop-application strong')).map(item => item.textContent?.trim());
        const visibleTile = document.querySelector('.desktop-page[aria-hidden="false"] .desktop-application');
        visibleTile?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: innerWidth - 2, clientY: innerHeight - 2 }));
        await new Promise(resolve => setTimeout(resolve, 80));
        const contextRect = document.querySelector('.context-menu')?.getBoundingClientRect();
        const menuWithinViewport = contextRect ? contextRect.left >= 0 && contextRect.top >= 0 && contextRect.right <= innerWidth && contextRect.bottom <= innerHeight : false;
        const appMenuLabels = Array.from(document.querySelectorAll('.context-menu button')).map(item => item.textContent?.trim());
        document.body.click();
        document.querySelector('.desktop-page-controls > button:last-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 350));
        const secondPageNames = Array.from(document.querySelectorAll('.desktop-page[aria-hidden="false"] .desktop-application strong')).map(item => item.textContent?.trim());
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 350));
        document.querySelector('.desktop-shortcut--folder')?.click();
        await new Promise(resolve => setTimeout(resolve, 150));
        const folderStats = {
          open: Boolean(document.querySelector('.folder-panel')),
          applications: document.querySelectorAll('.folder-panel__grid button').length,
          realIcons: document.querySelectorAll('.folder-panel__grid .application-icon--real').length
        };
        document.querySelector('.folder-panel__heading button:first-of-type')?.click();
        await new Promise(resolve => setTimeout(resolve, 200));
        const folderEditorStats = {
          open: Boolean(document.querySelector('.folder-editor')),
          listedApplications: document.querySelectorAll('.folder-editor__apps > button').length,
          selectedApplications: document.querySelectorAll('.folder-editor__apps > button.is-selected').length
        };
        document.querySelector('.folder-editor .icon-command')?.click();
        return {
          pageDots: document.querySelectorAll('.desktop-page-dots button').length,
          firstPageTiles: firstPageNames.length,
          firstPageRealIcons: document.querySelectorAll('.desktop-page:nth-child(2) .application-icon--real').length,
          pagesDiffer: firstPageNames[0] !== secondPageNames[0],
          appMenuLabels,
          menuWithinViewport,
          folderStats,
          folderEditorStats,
          navigationLabels: Array.from(document.querySelectorAll('.dock__item--navigation')).map(item => item.textContent?.trim())
        };
      })()`
  : action === "ui-v3"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 250));
        const shellButton = document.querySelector('.dock__item--shell-system');
        shellButton?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: innerWidth - 40, clientY: innerHeight - 2 }));
        await new Promise(resolve => setTimeout(resolve, 80));
        const menuOpened = Boolean(document.querySelector('.context-menu'));
        document.elementFromPoint(20, 200)?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 20, clientY: 200 }));
        await new Promise(resolve => setTimeout(resolve, 80));
        const menuDismissed = !document.querySelector('.context-menu');

        const layoutButtons = Array.from(document.querySelectorAll('.desktop-layout-switcher button'));
        const layoutWidths = {};
        for (const button of layoutButtons) {
          button.click();
          await new Promise(resolve => setTimeout(resolve, 220));
          layoutWidths[button.textContent.trim()] = Math.round(document.querySelector('.desktop-shortcut')?.getBoundingClientRect().width ?? 0);
        }
        layoutButtons.find(button => button.textContent.includes('Balanced'))?.click();

        document.querySelector('.status-pill--command')?.click();
        await new Promise(resolve => setTimeout(resolve, 5000));
        const activity = {
          open: Boolean(document.querySelector('.background-panel')),
          summaryItems: document.querySelectorAll('.activity-summary > div').length,
          rows: document.querySelectorAll('.background-row').length,
          windowsTrayAction: Array.from(document.querySelectorAll('.background-panel button')).some(button => button.textContent.includes('Windows tray'))
        };
        await window.atlasShell.setActivePanel(null);
        await new Promise(resolve => setTimeout(resolve, 150));

        document.querySelector('button[aria-label="Open quick controls"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 250));
        const quickLaunches = Array.from(document.querySelectorAll('.quick-launch-grid strong')).map(item => item.textContent.trim());
        Array.from(document.querySelectorAll('.quick-launch-grid button')).find(button => button.textContent.includes('Storage Cleanup'))?.click();
        const cleanupDeadline = Date.now() + 30000;
        while (!document.querySelector('.cleanup-dialog') || document.querySelector('.cleanup-summary')?.textContent.includes('Analyzing')) {
          if (Date.now() > cleanupDeadline) break;
          await new Promise(resolve => setTimeout(resolve, 200));
        }
        const cleanup = {
          open: Boolean(document.querySelector('.cleanup-dialog')),
          modes: document.querySelectorAll('.cleanup-modes button').length,
          locations: document.querySelectorAll('.cleanup-locations > div').length,
          cleanButtonDisabled: document.querySelector('.cleanup-dialog__footer .glass-button:last-child')?.disabled ?? null
        };
        document.querySelector('.cleanup-dialog .icon-command')?.click();
        await window.atlasShell.setActivePanel(null);

        return {
          menuOpened,
          menuDismissed,
          layoutWidths,
          layoutsAreDistinct: new Set(Object.values(layoutWidths)).size === 3,
          activity,
          quickLaunches,
          cleanup,
          steamCropIcons: document.querySelectorAll('.application-icon--round-crop').length
        };
      })()`
  : action === "ui-v4"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 4500));
        const snapshot = await window.atlasShell.getSnapshot();
        const explorer = snapshot.state.shortcuts.find(item => item.id === 'explorer');
        const home = {
          workspaceHeading: document.querySelector('.desktop-workspace__heading h2')?.textContent?.trim() ?? null,
          vitalMeters: document.querySelectorAll('.pc-overview__metrics > div').length,
          quickAccess: Array.from(document.querySelectorAll('.pc-access__grid strong')).map(item => item.textContent.trim()),
          windowCloseButtons: document.querySelectorAll('.window-mini-list__close').length,
          nativeExplorerDefault: explorer?.launch?.kind === 'known' && explorer?.launch?.known === 'explorer',
          explorerStatus: explorer?.statusLabel ?? null
        };
        const dock = {
          navigation: Array.from(document.querySelectorAll('.dock__item--navigation')).map(item => item.getAttribute('aria-label')),
          navigationCount: document.querySelectorAll('.dock__item--navigation').length,
          runningZone: Boolean(document.querySelector('.dock__running-apps')),
          controls: Boolean(document.querySelector('.dock__quick[aria-label="PC controls"]'))
        };

        await window.atlasShell.setActivePanel('background');
        const activityDeadline = Date.now() + 30000;
        while (Date.now() < activityDeadline) {
          const rows = document.querySelectorAll('.background-row').length;
          const tabs = document.querySelectorAll('.activity-tabs button').length;
          if (tabs === 4 && rows > 0) break;
          await new Promise(resolve => setTimeout(resolve, 250));
        }
        const activityTabs = Array.from(document.querySelectorAll('.activity-tabs button')).map(item => item.textContent.replace(/\\s+/g, ' ').trim());
        const running = {
          rows: document.querySelectorAll('.background-row').length,
          closeAppButtons: Array.from(document.querySelectorAll('.background-row button')).filter(item => item.textContent.trim() === 'Close app').length,
          endTaskButtons: Array.from(document.querySelectorAll('.background-row button')).filter(item => item.textContent.trim() === 'End task').length
        };
        Array.from(document.querySelectorAll('.activity-tabs button')).find(item => item.textContent.includes('Windows'))?.click();
        await new Promise(resolve => setTimeout(resolve, 250));
        const windows = {
          rows: document.querySelectorAll('.background-row--window').length,
          closeButtons: Array.from(document.querySelectorAll('.background-row--window button')).filter(item => item.textContent.trim() === 'Close').length
        };
        await window.atlasShell.setActivePanel('quick');
        await new Promise(resolve => setTimeout(resolve, 350));
        const controls = {
          pcTools: Array.from(document.querySelectorAll('.pc-tool-grid strong')).map(item => item.textContent.trim()),
          atlasTools: Array.from(document.querySelectorAll('.quick-launch-grid strong')).map(item => item.textContent.trim()),
          powerActions: Array.from(document.querySelectorAll('.quick-power-row button')).map(item => item.textContent.trim()),
          vitalMeters: document.querySelectorAll('.pc-vitals > div').length
        };
        return {
          telemetry: {
            cpuPercent: snapshot.systemControls?.cpuPercent ?? null,
            memoryTotalBytes: snapshot.systemControls?.memoryTotalBytes ?? null,
            processCount: snapshot.systemControls?.processCount ?? null,
            driveTotalBytes: snapshot.systemControls?.systemDriveTotalBytes ?? null
          },
          home,
          dock,
          activity: { tabs: activityTabs, running, windows },
          controls
        };
      })()`
  : action === "ui-v5"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 500));
        const activePage = document.querySelector('.desktop-page--applications[aria-hidden="false"]');
        const compactIconWidth = Math.round(activePage?.querySelector('.desktop-application__icon')?.getBoundingClientRect().width ?? 0);
        const compactColumns = getComputedStyle(activePage?.querySelector('.desktop-application-grid')).gridTemplateColumns.split(' ').length;
        const filterLabels = Array.from(activePage?.querySelectorAll('.application-library-sidebar nav button') ?? []).map(item => item.textContent.replace(/\\s+/g, ' ').trim());
        activePage?.querySelector('button[aria-label="Comfortable application grid"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 250));
        const comfortablePage = document.querySelector('.desktop-page--applications[aria-hidden="false"]');
        const comfortableIconWidth = Math.round(comfortablePage?.querySelector('.desktop-application__icon')?.getBoundingClientRect().width ?? 0);
        comfortablePage?.querySelector('button[aria-label="Compact application grid"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 250));
        const finalPage = document.querySelector('.desktop-page--applications[aria-hidden="false"]');
        const search = finalPage?.querySelector('.application-library-search input');
        const gridRect = finalPage?.querySelector('.desktop-application-grid')?.getBoundingClientRect();
        const dockRect = document.querySelector('.dock__surface')?.getBoundingClientRect();
        return {
          filters: filterLabels,
          densityControls: finalPage?.querySelectorAll('.application-density-switcher button').length ?? 0,
          compactColumns,
          compactIconWidth,
          comfortableIconWidth,
          densitiesDiffer: comfortableIconWidth > compactIconWidth,
          searchPlaceholder: search?.getAttribute('placeholder') ?? null,
          visibleTiles: finalPage?.querySelectorAll('.desktop-application').length ?? 0,
          dockNavigationLabelsHidden: Array.from(document.querySelectorAll('.dock__item--navigation small')).every(item => getComputedStyle(item).display === 'none'),
          dockHeight: Math.round(dockRect?.height ?? 0),
          gridClearsDock: Boolean(gridRect && dockRect && gridRect.bottom <= dockRect.top)
        };
      })()`
  : action === "open-files"
    ? "window.atlasShell.openFileManager().then(() => ({ opened: true }))"
  : action === "open-native-files"
    ? "window.atlasShell.systemAction({ type: 'openTool', tool: 'fileExplorer' })"
  : action === "files-v2"
    ? `(async () => {
        await new Promise(resolve => setTimeout(resolve, 500));
        const filters = Array.from(document.querySelectorAll('.files-filter button')).map(item => item.textContent.trim());
        const views = Array.from(document.querySelectorAll('.files-view-switcher button')).map(item => item.textContent.trim());
        const places = Array.from(document.querySelectorAll('.files-sidebar button')).map(item => item.textContent.replace(/\\s+/g, ' ').trim());
        const hiddenEnabled = document.querySelector('.files-commandbar label input')?.checked ?? false;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', ctrlKey: true, bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 80));
        const addressEditing = Boolean(document.querySelector('.files-address-input'));
        document.querySelector('.files-address-input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        Array.from(document.querySelectorAll('.files-view-switcher button')).find(button => button.textContent.includes('Compact'))?.click();
        await new Promise(resolve => setTimeout(resolve, 80));
        return {
          filters,
          views,
          places,
          hiddenEnabled,
          addressEditing,
          compactActive: Boolean(document.querySelector('.files-content--compact')),
          entries: document.querySelectorAll('.files-entry').length,
          genericVisualIcons: document.querySelectorAll('.files-entry__icon > i').length,
          footer: document.querySelector('.files-status')?.textContent.trim() ?? null
        };
      })()`
  : action === "ui-v6"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 500));
        const original = (await window.atlasShell.getSnapshot()).state.settings;
        const arrange = document.querySelector('.desktop-arrange-toggle');
        if (document.querySelector('.desktop-grid-shell--editing')) arrange?.click();
        await new Promise(resolve => setTimeout(resolve, 100));
        arrange?.click();
        await new Promise(resolve => setTimeout(resolve, 180));
        const cells = Array.from(document.querySelectorAll('.desktop-grid > .desktop-shortcut')).map(item => {
          const style = getComputedStyle(item);
          return style.gridColumnStart + ':' + style.gridRowStart;
        });
        const arrangeState = {
          active: Boolean(document.querySelector('.desktop-grid-shell--editing')),
          handles: document.querySelectorAll('.desktop-shortcut__move-handle').length,
          guideVisible: getComputedStyle(document.querySelector('.desktop-grid')).backgroundImage !== 'none',
          uniqueCells: new Set(cells).size === cells.length
        };
        arrange?.click();

        await window.atlasShell.setActivePanel('quick');
        await new Promise(resolve => setTimeout(resolve, 160));
        const quickOpened = Boolean(document.querySelector('.quick-panel'));
        document.querySelector('.panel-layer')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 180));
        const quickBackdropClosed = !document.querySelector('.quick-panel');
        await window.atlasShell.setActivePanel('quick');
        await new Promise(resolve => setTimeout(resolve, 120));
        document.querySelector('.quick-panel .panel-close-button')?.click();
        await new Promise(resolve => setTimeout(resolve, 600));
        const quickButtonClosed = !document.querySelector('.quick-panel');

        document.querySelector('.shell-control > button')?.click();
        await new Promise(resolve => setTimeout(resolve, 100));
        const shellMenuOpened = Boolean(document.querySelector('.shell-control__menu'));
        Array.from(document.querySelectorAll('.shell-control__menu button')).find(button => button.textContent.includes('Shell Settings'))?.click();
        await new Promise(resolve => setTimeout(resolve, 180));
        const shellMenuClosedOnAction = !document.querySelector('.shell-control__menu');
        const settingsOpened = Boolean(document.querySelector('.settings-panel'));
        document.querySelector('.settings-panel .panel-close-button')?.click();

        await window.atlasShell.updateSettings({ accentTone: 'rose', surfaceStyle: 'clear', dockStyle: 'edge' });
        await new Promise(resolve => setTimeout(resolve, 180));
        const personalization = {
          accent: document.documentElement.dataset.accent,
          surface: document.documentElement.dataset.surface,
          dockStyle: document.documentElement.dataset.dockStyle
        };
        await window.atlasShell.updateSettings({ accentTone: original.accentTone, surfaceStyle: original.surfaceStyle, dockStyle: original.dockStyle });

        const before = await window.atlasShell.getSnapshot();
        const shortcutId = before.state.shortcuts.find(item => !item.hidden)?.id;
        const folder = await window.atlasShell.createFolder('V6 Folder Test', undefined, [], shortcutId ? [shortcutId] : []);
        const afterCreate = await window.atlasShell.getSnapshot();
        const saved = afterCreate.state.folders.find(item => item.id === folder.id);
        await window.atlasShell.deleteFolder(folder.id);
        return {
          arrangeState,
          quickOpened,
          quickBackdropClosed,
          quickButtonClosed,
          shellMenuOpened,
          shellMenuClosedOnAction,
          settingsOpened,
          personalization,
          widgets: Array.from(document.querySelectorAll('.home-stack > .glass')).map(item => item.className),
          folderShortcutSaved: shortcutId ? saved?.shortcutIds.includes(shortcutId) === true : true
        };
      })()`
  : action === "folder-crud"
    ? `(async () => {
        const before = await window.atlasShell.getSnapshot();
        const identities = before.applications.slice(0, 2).map(application => application.identityKey);
        const folder = await window.atlasShell.createFolder('ATLAS UX Test', undefined, identities.slice(0, 1));
        await window.atlasShell.updateFolder(folder.id, 'ATLAS UX Test Updated', identities);
        const updated = await window.atlasShell.getSnapshot();
        const saved = updated.state.folders.find(item => item.id === folder.id);
        await window.atlasShell.deleteFolder(folder.id);
        const after = await window.atlasShell.getSnapshot();
        return {
          created: Boolean(folder.id),
          updatedName: saved?.name ?? null,
          savedApplicationCount: saved?.applicationIdentityKeys.length ?? -1,
          cleanedUp: !after.state.folders.some(item => item.id === folder.id),
          originalFolderCountRestored: before.state.folders.length === after.state.folders.length
        };
      })()`
  : action === "capture-apps"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        await new Promise(resolve => setTimeout(resolve, 200));
        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 600));
        return { page: 'apps', tiles: document.querySelectorAll('.desktop-page[aria-hidden="false"] .desktop-application').length };
      })()`
  : action === "capture-apps-v5"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 700));
        document.querySelector('.desktop-page--applications[aria-hidden="false"] button[aria-label="Compact application grid"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 250));
        return {
          page: 'application-library',
          filters: document.querySelectorAll('.desktop-page--applications[aria-hidden="false"] .application-library-sidebar nav button').length,
          tiles: document.querySelectorAll('.desktop-page--applications[aria-hidden="false"] .desktop-application').length
        };
      })()`
  : action === "capture-steam-icon-v5"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 400));
        const input = document.querySelector('.desktop-page--applications[aria-hidden="false"] .application-library-search input');
        const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        valueSetter?.call(input, 'Steam');
        input?.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 500));
        return {
          query: input?.value ?? null,
          results: Array.from(document.querySelectorAll('.desktop-page--applications[aria-hidden="false"] .desktop-application strong')).map(item => item.textContent?.trim()),
          realIcons: document.querySelectorAll('.desktop-page--applications[aria-hidden="false"] .application-icon--real').length
        };
      })()`
  : action === "capture-folder"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        await new Promise(resolve => setTimeout(resolve, 200));
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 350));
        document.querySelector('.desktop-shortcut--folder')?.click();
        await new Promise(resolve => setTimeout(resolve, 350));
        return { folder: document.querySelector('.folder-panel__heading strong')?.textContent?.trim() ?? null };
      })()`
  : action === "capture-folder-editor"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        await new Promise(resolve => setTimeout(resolve, 200));
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 350));
        document.querySelector('.desktop-shortcut--folder')?.click();
        await new Promise(resolve => setTimeout(resolve, 200));
        document.querySelector('.folder-panel__heading button:first-of-type')?.click();
        await new Promise(resolve => setTimeout(resolve, 350));
        return { editor: Boolean(document.querySelector('.folder-editor')), applications: document.querySelectorAll('.folder-editor__apps > button').length };
      })()`
  : action === "capture-context-menu"
    ? `(async () => {
        document.querySelector('.folder-editor .icon-command')?.click();
        document.querySelector('.folder-panel .icon-command')?.click();
        await window.atlasShell.setActivePanel(null);
        await new Promise(resolve => setTimeout(resolve, 250));
        const shellButton = document.querySelector('.dock__item--shell-system');
        shellButton?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: innerWidth - 80, clientY: innerHeight - 2 }));
        await new Promise(resolve => setTimeout(resolve, 200));
        const rect = document.querySelector('.context-menu')?.getBoundingClientRect();
        return { menu: Boolean(rect), top: rect?.top ?? null, bottom: rect?.bottom ?? null, viewportHeight: innerHeight };
      })()`
  : action === "capture-home-v3"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 400));
        return { page: 'home', activityButton: Boolean(document.querySelector('.status-pill--command')) };
      })()`
  : action === "capture-home-v4"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 4200));
        return { page: 'home', vitals: document.querySelectorAll('.pc-overview__metrics > div').length, quickAccess: document.querySelectorAll('.pc-access__grid button').length };
      })()`
  : action === "capture-home-v6"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 800));
        if (!document.querySelector('.desktop-grid-shell--editing')) document.querySelector('.desktop-arrange-toggle')?.click();
        await new Promise(resolve => setTimeout(resolve, 250));
        return {
          arrange: Boolean(document.querySelector('.desktop-grid-shell--editing')),
          shortcuts: document.querySelectorAll('.desktop-grid > .desktop-shortcut').length,
          widgets: document.querySelectorAll('.home-stack > .glass').length
        };
      })()`
  : action === "ui-v7"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.folder-panel .panel-close-button')?.click();
        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 500));
        const page = document.querySelector('.desktop-page--applications[aria-hidden="false"]');
        const sidebarFolder = page?.querySelector('.application-sidebar-folders > button');
        sidebarFolder?.click();
        await new Promise(resolve => setTimeout(resolve, 180));
        const folderFromSidebar = Boolean(document.querySelector('.folder-panel'));
        document.querySelector('.folder-panel .panel-close-button')?.click();
        page?.querySelector('button[aria-label="Application list"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 160));
        const listRows = page?.querySelectorAll('.desktop-application-grid--list .desktop-application').length ?? 0;
        page?.querySelector('button[aria-label="Icon grid"]')?.click();
        page?.querySelector('.application-library-sidebar > header > button')?.click();
        await new Promise(resolve => setTimeout(resolve, 160));
        const sidebarCollapsed = page?.classList.contains('is-sidebar-collapsed') ?? false;
        page?.querySelector('.application-sidebar-toggle')?.click();
        const shelfFolder = page?.querySelector('.application-folder-shelf > div > button:not(.application-folder-shelf__new)');
        shelfFolder?.click();
        await new Promise(resolve => setTimeout(resolve, 180));
        const folderFromShelf = Boolean(document.querySelector('.folder-panel'));
        document.querySelector('.folder-panel .panel-close-button')?.click();
        document.querySelector('.dock__folder-stack')?.click();
        await new Promise(resolve => setTimeout(resolve, 180));
        const folderFromDock = Boolean(document.querySelector('.folder-panel'));
        const dropZone = Boolean(document.querySelector('.folder-panel__drop-zone'));
        document.querySelector('.folder-panel .panel-close-button')?.click();
        await window.atlasShell.setActivePanel('quick');
        await new Promise(resolve => setTimeout(resolve, 120));
        document.querySelector('.quick-panel .panel-close-button')?.click();
        await new Promise(resolve => setTimeout(resolve, 120));
        const quickPanelClosed = !document.querySelector('.quick-panel');
        return {
          folderFromSidebar,
          folderFromShelf,
          folderFromDock,
          dropZone,
          listRows,
          sidebarCollapsed,
          inspector: Boolean(page?.querySelector('.application-inspector')),
          dockStacks: document.querySelectorAll('.dock__folder-stack').length,
          quickPanelClosed
        };
      })()`
  : action === "ui-v8"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('button[aria-label="Open ATLAS Shell menu"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 800));
        const menu = document.querySelector('.shell-control__menu');
        const menuRect = menu?.getBoundingClientRect();
        const menuVisible = Boolean(menuRect && menuRect.width > 0 && menuRect.height > 0 && menuRect.top >= 0 && menuRect.right <= innerWidth && getComputedStyle(menu).visibility !== 'hidden');
        const menuQuickActions = Array.from(menu?.querySelectorAll('.shell-control__quick button') ?? []).map(item => item.textContent.trim());
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 200 }));
        await new Promise(resolve => setTimeout(resolve, 100));
        const menuDismissed = !document.querySelector('.shell-control__menu');

        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 500));
        const page = document.querySelector('.desktop-page--applications[aria-hidden="false"]');
        const grid = page?.querySelector('.desktop-application-grid');
        const gridScrollFree = Boolean(grid && grid.scrollHeight <= grid.clientHeight + 1 && getComputedStyle(grid).overflowY === 'hidden');
        const visibleApps = page?.querySelectorAll('.desktop-application').length ?? 0;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
        const searchFocused = document.activeElement === page?.querySelector('.application-library-search input');
        page?.querySelector('button[aria-label="Application list"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 180));
        const list = page?.querySelector('.desktop-application-grid--list');
        const listScrollFree = Boolean(list && list.scrollHeight <= list.clientHeight + 1 && getComputedStyle(list).overflowY === 'hidden');
        return { menuVisible, menuQuickActions, menuDismissed, gridScrollFree, listScrollFree, visibleApps, searchFocused };
      })()`
  : action === "ui-v9"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 500));
        document.querySelector('.desktop-page--applications[aria-hidden="false"] button[aria-label="Icon grid"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 800));
        let activePage = document.querySelector('.desktop-page--applications[aria-hidden="false"]');
        let grid = activePage?.querySelector('.desktop-application-grid');
        const gridResult = {
          pages: document.querySelectorAll('.desktop-page-dots button').length - 1,
          applications: activePage?.querySelectorAll('.desktop-application').length ?? 0,
          scrollFree: Boolean(grid && grid.scrollHeight <= grid.clientHeight + 1 && getComputedStyle(grid).overflowY === 'hidden')
        };
        activePage?.querySelector('button[aria-label="Application list"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 500));
        activePage = document.querySelector('.desktop-page--applications[aria-hidden="false"]');
        grid = activePage?.querySelector('.desktop-application-grid--list');
        const listResult = {
          pages: document.querySelectorAll('.desktop-page-dots button').length - 1,
          applications: activePage?.querySelectorAll('.desktop-application').length ?? 0,
          columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0,
          scrollFree: Boolean(grid && grid.scrollHeight <= grid.clientHeight + 1 && getComputedStyle(grid).overflowY === 'hidden')
        };
        const search = activePage?.querySelector('.application-library-search input');
        if (search) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          setter?.call(search, 'ChatGPT');
          search.dispatchEvent(new Event('input', { bubbles: true }));
        }
        await new Promise(resolve => setTimeout(resolve, 250));
        return {
          grid: gridResult,
          list: listResult,
          searchPages: document.querySelectorAll('.desktop-page-dots button').length - 1,
          searchResults: document.querySelector('.desktop-page--applications[aria-hidden="false"]')?.querySelectorAll('.desktop-application').length ?? 0
        };
      })()`
  : action === "capture-apps-v9"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 350));
        const search = document.querySelector('.desktop-page--applications[aria-hidden="false"] .application-library-search input');
        if (search && search.value) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          setter?.call(search, '');
          search.dispatchEvent(new Event('input', { bubbles: true }));
          await new Promise(resolve => setTimeout(resolve, 200));
        }
        document.querySelector('.desktop-page--applications[aria-hidden="false"] button[aria-label="Icon grid"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 850));
        const page = document.querySelector('.desktop-page--applications[aria-hidden="false"]');
        const grid = page?.querySelector('.desktop-application-grid');
        return {
          pages: document.querySelectorAll('.desktop-page-dots button').length - 1,
          applications: page?.querySelectorAll('.desktop-application').length ?? 0,
          scrollHeight: grid?.scrollHeight ?? 0,
          clientHeight: grid?.clientHeight ?? 0
        };
      })()`
  : action === "capture-menu-v8"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        if (!document.querySelector('.shell-control__menu')) document.querySelector('button[aria-label="Open ATLAS Shell menu"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 300));
        return { menu: Boolean(document.querySelector('.shell-control__menu')), quickActions: document.querySelectorAll('.shell-control__quick button').length };
      })()`
  : action === "capture-apps-v8"
    ? `(async () => {
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 200 }));
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 450));
        document.querySelector('.desktop-page--applications[aria-hidden="false"] button[aria-label="Icon grid"]')?.click();
        await new Promise(resolve => setTimeout(resolve, 800));
        const activePage = document.querySelector('.desktop-page--applications[aria-hidden="false"]');
        const grid = activePage?.querySelector('.desktop-application-grid');
        return { applications: activePage?.querySelectorAll('.desktop-application').length ?? 0, scrollHeight: grid?.scrollHeight ?? 0, clientHeight: grid?.clientHeight ?? 0 };
      })()`
  : action === "capture-files-v8"
    ? `(async () => {
        await new Promise(resolve => setTimeout(resolve, 550));
        document.querySelector('.files-entry')?.click();
        await new Promise(resolve => setTimeout(resolve, 160));
        return {
          entries: document.querySelectorAll('.files-entry').length,
          overviewStats: document.querySelectorAll('.files-overview-bar > span').length,
          commands: document.querySelectorAll('.files-command').length,
          inspector: Boolean(document.querySelector('.files-inspector')),
          nativeExplorerFallback: Boolean(document.querySelector('.files-status button'))
        };
      })()`
  : action === "capture-apps-v7"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.folder-panel .panel-close-button')?.click();
        document.querySelector('.desktop-page-tabs button:nth-child(2)')?.click();
        await new Promise(resolve => setTimeout(resolve, 700));
        const page = document.querySelector('.desktop-page--applications[aria-hidden="false"]');
        page?.querySelector('.application-sidebar-toggle')?.click();
        page?.querySelector('button[aria-label="Icon grid"]')?.click();
        return {
          applications: page?.querySelectorAll('.desktop-application').length ?? 0,
          folders: page?.querySelectorAll('.application-folder-shelf > div > button:not(.application-folder-shelf__new)').length ?? 0,
          inspector: Boolean(page?.querySelector('.application-inspector'))
        };
      })()`
  : action === "capture-folder-v7"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.folder-window__controls button:last-child')?.click();
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 300));
        document.querySelector('.desktop-shortcut--folder')?.click();
        await new Promise(resolve => setTimeout(resolve, 260));
        return {
          open: Boolean(document.querySelector('.folder-window')),
          portalAtBody: document.querySelector('.folder-backdrop')?.parentElement === document.body,
          applications: document.querySelectorAll('.folder-window__grid > button').length,
          search: Boolean(document.querySelector('.folder-window__toolbar input')),
          dropZone: Boolean(document.querySelector('.folder-window__drop-zone'))
        };
      })()`
  : action === "capture-windows-v7"
    ? `(async () => {
        document.querySelector('.folder-panel .panel-close-button')?.click();
        await window.atlasShell.setActivePanel('switcher');
        await new Promise(resolve => setTimeout(resolve, 450));
        return {
          panel: Boolean(document.querySelector('.window-switcher')),
          scenes: document.querySelectorAll('.window-spaces > button').length,
          groups: document.querySelectorAll('.window-stage-rail > button').length,
          windows: document.querySelectorAll('.window-card').length
        };
      })()`
  : action === "capture-settings-v6"
    ? `(async () => {
        await window.atlasShell.setActivePanel('settings');
        await new Promise(resolve => setTimeout(resolve, 400));
        return {
          panel: Boolean(document.querySelector('.settings-panel')),
          accentChoices: document.querySelectorAll('.accent-row button').length,
          preview: Boolean(document.querySelector('.appearance-preview'))
        };
      })()`
  : action === "capture-quick-v6"
    ? `(async () => {
        await window.atlasShell.setActivePanel('quick');
        await new Promise(resolve => setTimeout(resolve, 450));
        return {
          panel: Boolean(document.querySelector('.quick-panel')),
          close: Boolean(document.querySelector('.quick-panel .panel-close-button')),
          tools: document.querySelectorAll('.pc-tool-grid button').length
        };
      })()`
  : action === "capture-activity-v4"
    ? `(async () => {
        await window.atlasShell.setActivePanel('background');
        const deadline = Date.now() + 30000;
        while (Date.now() < deadline && document.querySelectorAll('.background-row').length === 0) await new Promise(resolve => setTimeout(resolve, 250));
        return { rows: document.querySelectorAll('.background-row').length, tabs: document.querySelectorAll('.activity-tabs button').length, endTask: Array.from(document.querySelectorAll('.background-row button')).filter(item => item.textContent.trim() === 'End task').length };
      })()`
  : action === "capture-controls-v4"
    ? `(async () => {
        await window.atlasShell.setActivePanel('quick');
        await new Promise(resolve => setTimeout(resolve, 500));
        return { tools: document.querySelectorAll('.pc-tool-grid button').length, power: document.querySelectorAll('.quick-power-row button').length };
      })()`
  : action === "capture-activity-v3"
    ? `(async () => {
        await window.atlasShell.setActivePanel('background');
        await new Promise(resolve => setTimeout(resolve, 5000));
        return { rows: document.querySelectorAll('.background-row').length, summary: document.querySelectorAll('.activity-summary > div').length };
      })()`
  : action === "capture-cleanup-v3"
    ? `(async () => {
        await window.atlasShell.setActivePanel('quick');
        await new Promise(resolve => setTimeout(resolve, 250));
        Array.from(document.querySelectorAll('.quick-launch-grid button')).find(button => button.textContent.includes('Storage Cleanup'))?.click();
        const deadline = Date.now() + 30000;
        while ((!document.querySelector('.cleanup-dialog') || document.querySelector('.cleanup-summary')?.textContent.includes('Analyzing')) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 200));
        return { open: Boolean(document.querySelector('.cleanup-dialog')), locations: document.querySelectorAll('.cleanup-locations > div').length };
      })()`
  : action === "capture-files-v2"
    ? `(async () => {
        Array.from(document.querySelectorAll('.files-filter button')).find(button => button.textContent.includes('All'))?.click();
        Array.from(document.querySelectorAll('.files-view-switcher button')).find(button => button.textContent.includes('List'))?.click();
        await new Promise(resolve => setTimeout(resolve, 300));
        return { window: 'files', entries: document.querySelectorAll('.files-entry').length };
      })()`
  : action === "capture-files-v6"
    ? `(async () => {
        await new Promise(resolve => setTimeout(resolve, 450));
        document.querySelector('.files-entry')?.click();
        await new Promise(resolve => setTimeout(resolve, 200));
        return {
          window: 'files',
          entries: document.querySelectorAll('.files-entry').length,
          inspector: Boolean(document.querySelector('.files-inspector')),
          selected: Boolean(document.querySelector('.files-entry.is-selected'))
        };
      })()`
  : action === "capture-hud-v7"
    ? `(async () => {
        await window.atlasShell.setActivePanel(null);
        document.querySelector('.desktop-page-tabs button:first-child')?.click();
        await new Promise(resolve => setTimeout(resolve, 900));
        const root = document.querySelector('.shell-root');
        const stack = document.querySelector('.home-stack');
        return {
          widgets: stack?.querySelectorAll(':scope > .glass').length ?? 0,
          liveWindowCards: document.querySelectorAll('.live-windows-widget__grid article').length,
          geometry: root?.getAttribute('data-geometry'),
          widgetStyle: root?.getAttribute('data-widget-style'),
          stackScrollHeight: stack?.scrollHeight ?? 0,
          stackClientHeight: stack?.clientHeight ?? 0
        };
      })()`
  : action === "taskbar-state"
    ? "window.atlasShell.getSnapshot().then(snapshot => snapshot.taskbar)"
  : action === "rebuild-missing"
    ? "window.atlasShell.rebuildIcons('missing')"
  : action === "rebuild-all"
    ? "window.atlasShell.rebuildIcons('all')"
  : action === "diagnostics-ui"
    ? `(async () => {
        await window.atlasShell.shellAction('openDiagnostics');
        await new Promise(resolve => setTimeout(resolve, 500));
        return {
          panelOpen: Boolean(document.querySelector('.settings-panel')),
          shellIcon: Boolean(document.querySelector('.diagnostics-identity .application-icon--real')),
          actions: Array.from(document.querySelectorAll('.settings-content button')).map(item => item.textContent?.trim()).filter(Boolean)
        };
      })()`
  : action === "show-tray"
    ? "window.atlasShell.shellAction('showWindowsTray')"
  : action === "return-taskbar"
    ? "window.atlasShell.shellAction('returnToAtlasTaskbar')"
  : action === "exit"
    ? "window.atlasShell.exitAndRestore()"
    : null;
if (!expression) throw new Error(`Unsupported action: ${action}`);

const socket = new WebSocket(target.webSocketDebuggerUrl);
let result = await new Promise((resolve, reject) => {
  const timeoutMs = action.startsWith("rebuild-") ? 150000 : (action === "ui-v3" || action === "ui-v4") ? 45000 : 10000;
  const timeout = setTimeout(() => reject(new Error("Electron CDP request timed out.")), timeoutMs);
  socket.addEventListener("open", () => {
    socket.send(JSON.stringify({
      id: 1,
      method: "Runtime.evaluate",
      params: { expression, awaitPromise: true, returnByValue: true }
    }));
  });
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id !== 1) return;
    clearTimeout(timeout);
    if (message.error || message.result?.exceptionDetails) {
      reject(new Error(JSON.stringify(message.error ?? message.result.exceptionDetails)));
      return;
    }
    resolve(message.result?.result?.value ?? null);
  });
  socket.addEventListener("error", () => reject(new Error("Electron CDP connection failed.")));
});

if (action.startsWith("capture-")) {
  if (!outputPath) throw new Error("A screenshot path is required for capture actions.");
  const screenshotData = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Electron screenshot timed out.")), 10000);
    const listener = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== 2) return;
      clearTimeout(timeout);
      socket.removeEventListener("message", listener);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result.data);
    };
    socket.addEventListener("message", listener);
    socket.send(JSON.stringify({ id: 2, method: "Page.captureScreenshot", params: { format: "png", fromSurface: true } }));
  });
  await writeFile(outputPath, Buffer.from(screenshotData, "base64"));
  result = { ...result, screenshot: outputPath };
}

socket.close();
process.stdout.write(`${JSON.stringify(result)}\n`);
