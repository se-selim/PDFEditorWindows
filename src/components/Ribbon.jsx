import React from 'react';
import { useStore, useActive, useActions } from '../state/store.js';
import { Icon, ColorSwatch, Slider, ProBadge } from './ui.jsx';
import { launchTool, TOOLS } from '../tools/registry.js';
import { pageOp, flattenActive, importComments, exportComments } from '../state/menuActions.js';
import * as ops from '../core/pdfOps.js';
import { printTab } from '../core/print.js';
import { FIELD_TYPES } from '../core/formOps.js';
import { DEFAULT_SCALE, scaleLabel } from '../core/measure.js';

export const RIBBON_TABS = [
  ['home', 'Home', 'House', '#2563eb'], ['comment', 'Comment', 'PenLine', '#f59e0b'], ['view', 'View', 'Eye', '#a855f7'],
  ['document', 'Document', 'FileText', '#22c55e'], ['convert', 'Convert', 'ArrowLeftRight', '#ec4899'], ['tools', 'Tools', 'Wrench', '#06b6d4'],
  ['form', 'Form', 'ClipboardCheck', '#0ea5e9'], ['protect', 'Protect', 'ShieldCheck', '#ef4444'], ['ai', 'AI Assistant', 'Sparkles', '#8b5cf6'],
];

function Group({ title, children }) { return <div className="rb-group"><div className="rb-items">{children}</div><div className="rb-title">{title}</div></div>; }
function Item({ icon, label, onClick, active, disabled, title, pro, badge }) {
  const isPro = useStore((s) => s.license.isPro);
  return (
    <button className={`rb-item ${active ? 'active' : ''}`} onClick={onClick} disabled={disabled} title={title || label.replace('\n', ' ')}>
      <span className="rb-icon"><Icon name={icon} size={21} />{pro && !isPro && <span className="rb-pro">PRO</span>}{badge && <span className="rb-badge">{badge}</span>}</span>
      <span className="rb-label">{label}</span>
    </button>
  );
}
function Small({ icon, label, onClick, active, disabled, pro }) {
  const isPro = useStore((s) => s.license.isPro);
  return <button className={`rb-small ${active ? 'active' : ''}`} onClick={onClick} disabled={disabled} title={label}><Icon name={icon} size={13} /><span>{label}</span>{pro && !isPro && <ProBadge />}</button>;
}
function Column({ children }) { return <div className="rb-column">{children}</div>; }

const launch = (id) => () => launchTool(id, useStore.getState());
const proOf = (id) => TOOLS.find((t) => t.id === id)?.pro;

export default function Ribbon() {
  const ribbonTab = useStore((s) => s.ui.ribbonTab);
  const setUi = useStore((s) => s.setUi);
  return (
    <div className="ribbon">
      <div className="rb-tabs">
        {RIBBON_TABS.map(([id, label, icon, color]) => (
          <button key={id} className={`rb-tab ${ribbonTab === id ? 'active' : ''}`} style={{ '--tab': color }} onClick={() => setUi({ ribbonTab: id })}><Icon name={icon} size={13} />{label}</button>
        ))}
        <QuickNav />
      </div>
      <div className="rb-content" style={{ '--tab': RIBBON_TABS.find((t) => t[0] === ribbonTab)?.[3] }}>
        {ribbonTab === 'home' && <HomeTab />}
        {ribbonTab === 'comment' && <CommentTab />}
        {ribbonTab === 'view' && <ViewTab />}
        {ribbonTab === 'document' && <DocumentTab />}
        {ribbonTab === 'convert' && <ConvertTab />}
        {ribbonTab === 'tools' && <ToolsTab />}
        {ribbonTab === 'form' && <FormTab />}
        {ribbonTab === 'protect' && <ProtectTab />}
        {ribbonTab === 'ai' && <AITab />}
      </div>
    </div>
  );
}

function QuickNav() {
  const tab = useActive();
  const { prevPage, nextPage, zoomIn, zoomOut, setZoom, zoomFit, zoomWidth } = useActions('prevPage', 'nextPage', 'zoomIn', 'zoomOut', 'setZoom', 'zoomFit', 'zoomWidth');
  if (!tab?.pdf) return null;
  return (
    <div className="rb-quick">
      <span className="rb-pill"><button onClick={prevPage} disabled={tab.page <= 1}><Icon name="ChevronLeft" size={12} /></button><b>{tab.page}/{tab.numPages}</b><button onClick={nextPage} disabled={tab.page >= tab.numPages}><Icon name="ChevronRight" size={12} /></button></span>
      <span className="rb-pill"><button onClick={zoomOut}><Icon name="Minus" size={12} /></button>
        <select value="" onChange={(e) => { const v = e.target.value; if (v === 'fit') zoomFit(); else if (v === 'width') zoomWidth(); else setZoom(Number(v)); }} className="zoom-select">
          <option value="" hidden>{Math.round(tab.zoom * 100)}%</option>
          {[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((z) => <option key={z} value={z}>{z * 100}%</option>)}
          <option value="fit">Fit page</option><option value="width">Fit width</option>
        </select>
        <button onClick={zoomIn}><Icon name="Plus" size={12} /></button></span>
    </div>
  );
}

function HomeTab() {
  const s = useActions('ui', 'openPath', 'saveTab', 'setUi', 'setTool', 'zoomIn', 'zoomOut', 'zoomFit', 'zoomWidth', 'setZoom', 'setDisplayMode', 'firstPage', 'prevPage', 'nextPage', 'lastPage', 'historyBack', 'historyForward', 'toggleBookmark');
  const tab = useActive();
  const has = !!tab?.pdf;
  const tool = s.ui.tool;
  const openFiles = async () => { const paths = await window.pdfEditor.openFiles({ kind: 'pdf', multi: true }); for (const p of paths || []) await s.openPath(p); };
  return <>
    <Group title="File">
      <Item icon="FolderOpen" label="Open" onClick={openFiles} title="Open PDF (Ctrl+O)" />
      <Item icon="Save" label="Save" onClick={() => s.saveTab(tab.id)} disabled={!has} active={has && (tab.dirty || tab.annots.length > 0)} title="Save (Ctrl+S)" />
      <Item icon="LayoutGrid" label={'All\nTools'} onClick={() => s.setUi({ allTools: true })} title="Browse every tool (Ctrl+Shift+A)" />
    </Group>
    <Group title="Tools">
      <Item icon="Hand" label="Hand" active={tool === 'hand'} onClick={() => s.setTool('hand')} title="Hand / scroll tool (H)" />
      <Item icon="TextCursor" label="Select" active={tool === 'select'} onClick={() => s.setTool('select')} title="Select text (V)" />
      <Item icon="Type" label={'Add\nText'} active={tool === 'text'} onClick={() => s.setTool('text')} disabled={!has} title="Add a text box — click on the page and type" />
      <Item icon="TextCursorInput" label={'Edit\nText'} active={tool === 'editText'} onClick={launch('editText')} disabled={!has} pro={!!proOf('editText')} title="Edit existing text — click a line on the page and retype it" />
      <Item icon="PenLine" label="Sign" onClick={launch('signature')} disabled={!has} title="Add a signature" />
      <Item icon="Scan" label="Snapshot" active={tool === 'snapshot'} onClick={() => s.setTool('snapshot')} disabled={!has} title="Drag a region to copy it to the clipboard" />
    </Group>
    <Group title="Zoom">
      <Item icon="ZoomIn" label={'Zoom\nIn'} onClick={s.zoomIn} disabled={!has} />
      <Item icon="ZoomOut" label={'Zoom\nOut'} onClick={s.zoomOut} disabled={!has} />
      <Column>
        <Small icon="Maximize" label="Fit Page" onClick={s.zoomFit} disabled={!has} active={tab?.zoomMode === 'fit'} />
        <Small icon="MoveHorizontal" label="Fit Width" onClick={s.zoomWidth} disabled={!has} active={tab?.zoomMode === 'width'} />
        <Small icon="CircleDot" label="Actual Size" onClick={() => s.setZoom(1)} disabled={!has} />
      </Column>
    </Group>
    <Group title="View">
      <Item icon="RotateCcw" label={'Rotate\nLeft'} onClick={() => pageOp('Rotate left', (b) => ops.rotatePages(b, [tab.page - 1], -90))} disabled={!has} />
      <Item icon="RotateCw" label={'Rotate\nRight'} onClick={() => pageOp('Rotate right', (b) => ops.rotatePages(b, [tab.page - 1], 90))} disabled={!has} />
      {[[['single', 'Single Page', 'File'], ['continuous', 'Continuous', 'FileText']], [['two', 'Two Pages', 'BookOpen'], ['twoContinuous', 'Two Continuous', 'BookOpenText']]].map((col, k) => (
        <Column key={k}>
          {col.map(([m, l, i]) => <Small key={m} icon={i} label={l} active={tab?.displayMode === m} onClick={() => s.setDisplayMode(m)} disabled={!has} />)}
        </Column>
      ))}
    </Group>
    <Group title="Navigate">
      <Item icon="ChevronsLeft" label={'First\nPage'} onClick={s.firstPage} disabled={!has} />
      <Item icon="ChevronLeft" label={'Prev\nPage'} onClick={s.prevPage} disabled={!has} />
      <Item icon="ChevronRight" label={'Next\nPage'} onClick={s.nextPage} disabled={!has} />
      <Item icon="ChevronsRight" label={'Last\nPage'} onClick={s.lastPage} disabled={!has} />
      <Column>
        <Small icon="ArrowLeft" label="Back" onClick={s.historyBack} disabled={!has || !(tab.historyIndex > 0)} />
        <Small icon="ArrowRight" label="Forward" onClick={s.historyForward} disabled={!has || !(tab.historyIndex < tab.history.length - 1)} />
        <Small icon="Copy" label="Duplicate Page" onClick={() => pageOp('Duplicate page', (b) => ops.duplicatePage(b, tab.page - 1), { page: tab.page + 1 })} disabled={!has} />
      </Column>
    </Group>
    <Group title="View Mode">
      <Item icon="BookOpen" label={'Reading\nMode'} active={s.ui.readingMode} onClick={() => s.setUi((u) => ({ readingMode: !u.readingMode }))} disabled={!has} title="Distraction-free reading (Ctrl+Alt+R)" />
    </Group>
    <Group title="Markup">
      <Item icon="Highlighter" label="Highlight" active={tool === 'highlight'} onClick={() => s.setTool('highlight')} disabled={!has} />
      <Item icon={tab?.bookmarks?.includes(tab?.page) ? 'BookmarkCheck' : 'Bookmark'} label="Bookmark" active={tab?.bookmarks?.includes(tab?.page)} onClick={() => s.toggleBookmark()} disabled={!has} title="Toggle bookmark (Ctrl+B)" />
    </Group>
  </>;
}

function CommentTab() {
  const s = useActions('ui', 'style', 'setTool', 'setStyle', 'openSheet', 'undo', 'redo', 'setUi');
  const tab = useActive();
  const has = !!tab?.pdf;
  const tool = s.ui.tool;
  const P = (id) => !!proOf(id);
  const scaleText = (() => { try { return scaleLabel(tab?.measureScale || DEFAULT_SCALE); } catch { return 'Set scale'; } })();
  const st = s.style;
  const T = (id, icon, label, title) => <Item icon={icon} label={label} active={tool === id} onClick={() => s.setTool(id)} disabled={!has} title={title} />;
  return <>
    <Group title="Text Markup">
      {T('highlight', 'Highlighter', 'Highlight', 'Highlight — drag over text')}
      {T('underline', 'Underline', 'Underline', 'Underline — drag over text')}
      {T('strikethrough', 'Strikethrough', 'Strikeout', 'Strikethrough — drag over text')}
    </Group>
    <Group title="Typewriter">
      {T('text', 'Type', 'Text Box', 'Insert text box — click on the page and type')}
      {T('note', 'StickyNote', 'Sticky\nNote', 'Insert sticky note')}
      <Column>
        <label className="rb-field"><Icon name="ALargeSmall" size={13} /><select className="rb-select" value={st.fontSize} onChange={(e) => s.setStyle({ fontSize: Number(e.target.value) })}>{[8, 10, 12, 14, 16, 18, 20, 24, 28, 36, 48, 64].map((n) => <option key={n} value={n}>{n} pt</option>)}</select></label>
        <label className="rb-field"><Icon name="Palette" size={13} /><span>Text</span><input type="color" value={st.textColor} onChange={(e) => s.setStyle({ textColor: e.target.value })} /></label>
      </Column>
    </Group>
    <Group title="Drawing">
      {T('ink', 'Pencil', 'Draw', 'Freehand drawing')}
      {T('rect', 'Square', 'Rectangle', 'Draw rectangle')}
      {T('circle', 'Circle', 'Circle', 'Draw circle')}
      {T('line', 'Minus', 'Line', 'Draw line')}
      {T('arrow', 'MoveUpRight', 'Arrow', 'Draw arrow')}
    </Group>
    <Group title="Stamps & Signature">
      <Item icon="Stamp" label="Stamp" onClick={launch('stamp')} disabled={!has} />
      <Item icon="PenLine" label="Signature" onClick={launch('signature')} disabled={!has} />
      <Item icon="ImagePlus" label={'Insert\nImage'} onClick={launch('insertImage')} disabled={!has} title="Place an image on the page" />
    </Group>
    <Group title="Style">
      <div className="rb-style">
        <ColorSwatch value={st.color} onChange={(c) => s.setStyle({ color: c })} />
        <Slider label="Opacity" min={0.1} max={1} step={0.05} value={st.opacity} onChange={(v) => s.setStyle({ opacity: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label="Width" min={1} max={12} step={0.5} value={st.width} onChange={(v) => s.setStyle({ width: v })} format={(v) => `${v}px`} />
      </div>
    </Group>
    <Group title="Measure">
      <Item icon="RulerDimensionLine" label="Distance" active={tool === 'measureDistance'} onClick={() => s.setTool('measureDistance')} disabled={!has} pro={P('measure')} title="Click the two ends of a distance" />
      <Item icon="Spline" label="Perimeter" active={tool === 'measurePerimeter'} onClick={() => s.setTool('measurePerimeter')} disabled={!has} pro={P('measure')} title="Click each corner, then double-click to finish" />
      <Item icon="Shapes" label="Area" active={tool === 'measureArea'} onClick={() => s.setTool('measureArea')} disabled={!has} pro={P('measure')} title="Click around the shape, then double-click to close it" />
      <Column>
        <Small icon="Ruler" label="Set scale…" onClick={() => s.openSheet('measureScale')} disabled={!has} />
        <Small icon="PencilRuler" label={scaleText} onClick={() => s.openSheet('measureScale')} disabled={!has} />
      </Column>
    </Group>
    <Group title="Manage">
      <Item icon="Undo2" label="Undo" onClick={s.undo} disabled={!has || !tab.undo.length} title="Undo (Ctrl+Z)" />
      <Item icon="Redo2" label="Redo" onClick={s.redo} disabled={!has || !tab.redo.length} title="Redo (Ctrl+Shift+Z)" />
      <Item icon="ListChecks" label={'Annot.\nList'} onClick={() => s.setUi({ sidebarVisible: true, sidebarTab: 'annotations' })} disabled={!has} />
      <Item icon="BadgeCheck" label="Flatten" onClick={flattenActive} disabled={!has} title="Flatten annotations into page content" />
      <Column>
        <Small icon="FileInput" label="Import comments…" onClick={importComments} disabled={!has} />
        <Small icon="FileOutput" label="Export comments…" onClick={exportComments} disabled={!has} />
      </Column>
    </Group>
  </>;
}

function ViewTab() {
  const s = useActions('ui', 'setUi', 'setDisplayMode', 'zoomIn', 'zoomOut', 'zoomFit', 'zoomWidth', 'settings', 'saveSettings');
  const tab = useActive();
  const has = !!tab?.pdf;
  const ui = s.ui;
  const panels = [['thumbnails', 'Thumbnails', 'LayoutGrid'], ['bookmarks', 'Bookmarks', 'Bookmark'], ['search', 'Search', 'Search'], ['annotations', 'Annotations', 'MessageSquare'], ['attachments', 'Attachments', 'Paperclip'], ['layers', 'Layers', 'Layers']];
  return <>
    <Group title="Panels">
      <Item icon="PanelLeft" label="Sidebar" active={ui.sidebarVisible} onClick={() => s.setUi((u) => ({ sidebarVisible: !u.sidebarVisible }))} disabled={!has} title="Toggle sidebar (Ctrl+Alt+1)" />
      <Column>
        {panels.slice(0, 3).map(([id, l, i]) => <Small key={id} icon={i} label={l} active={ui.sidebarVisible && ui.sidebarTab === id} onClick={() => s.setUi({ sidebarVisible: true, sidebarTab: id })} disabled={!has} />)}
      </Column>
      <Column>
        {panels.slice(3).map(([id, l, i]) => <Small key={id} icon={i} label={l} active={ui.sidebarVisible && ui.sidebarTab === id} onClick={() => s.setUi({ sidebarVisible: true, sidebarTab: id })} disabled={!has} />)}
      </Column>
    </Group>
    <Group title="Page Display">
      {[['single', 'Single\nPage', 'File'], ['continuous', 'Continuous', 'FileText'], ['two', 'Two\nPages', 'BookOpen'], ['twoContinuous', 'Two\nContinuous', 'BookOpenText']].map(([m, l, i]) => (
        <Item key={m} icon={i} label={l} active={tab?.displayMode === m} onClick={() => s.setDisplayMode(m)} disabled={!has} />
      ))}
    </Group>
    <Group title="Zoom">
      <Item icon="ZoomIn" label={'Zoom\nIn'} onClick={s.zoomIn} disabled={!has} />
      <Item icon="ZoomOut" label={'Zoom\nOut'} onClick={s.zoomOut} disabled={!has} />
      <Item icon="Maximize" label={'Fit\nPage'} onClick={s.zoomFit} disabled={!has} active={tab?.zoomMode === 'fit'} />
      <Item icon="MoveHorizontal" label={'Fit\nWidth'} onClick={s.zoomWidth} disabled={!has} active={tab?.zoomMode === 'width'} />
    </Group>
    <Group title="Appearance">
      <Item icon={ui.nightMode ? 'Moon' : 'MoonStar'} label={'Night\nMode'} active={ui.nightMode} onClick={() => s.setUi((u) => ({ nightMode: !u.nightMode }))} title="Invert page colours (Ctrl+Alt+N)" />
      <Item icon="Expand" label={'Full\nScreen'} onClick={() => window.pdfEditor.windowFullScreen()} />
      <Column>
        {[['auto', 'Auto theme', 'SunMoon'], ['light', 'Light theme', 'Sun'], ['dark', 'Dark theme', 'Moon']].map(([t, l, i]) => <Small key={t} icon={i} label={l} active={s.settings.theme === t} onClick={() => s.saveSettings({ theme: t })} />)}
      </Column>
    </Group>
    <Group title="Compare">
      <Item icon="Columns2" label={'Compare\nPDFs'} active={ui.compareMode} onClick={launch('compare')} disabled={!has} pro />
    </Group>
  </>;
}

function DocumentTab() {
  const s = useActions('toast', 'setUi', 'openSheet', 'saveTab');
  const tab = useActive();
  const has = !!tab?.pdf;
  return <>
    <Group title="Pages">
      <Item icon="RotateCcw" label={'Rotate\nLeft'} onClick={() => pageOp('Rotate left', (b) => ops.rotatePages(b, [tab.page - 1], -90))} disabled={!has} />
      <Item icon="RotateCw" label={'Rotate\nRight'} onClick={() => pageOp('Rotate right', (b) => ops.rotatePages(b, [tab.page - 1], 90))} disabled={!has} />
      <Item icon="Trash2" label={'Delete\nPage'} onClick={() => { if (tab.numPages <= 1) return s.toast('A document must keep at least one page.', { error: true }); pageOp('Delete page', (b) => ops.deletePages(b, [tab.page - 1]), { page: Math.min(tab.page, tab.numPages - 1) }); }} disabled={!has} />
      <Column>
        <Small icon="ArrowUp" label="Move Up" onClick={() => pageOp('Move page up', (b) => ops.movePage(b, tab.page - 1, tab.page - 2), { page: tab.page - 1 })} disabled={!has || tab.page <= 1} />
        <Small icon="ArrowDown" label="Move Down" onClick={() => pageOp('Move page down', (b) => ops.movePage(b, tab.page - 1, tab.page), { page: tab.page + 1 })} disabled={!has || tab.page >= tab?.numPages} />
      </Column>
      <Column>
        <Small icon="RefreshCw" label="Rotate All" onClick={() => pageOp('Rotate all pages', (b) => ops.rotatePages(b, [...Array(tab.numPages).keys()], 90))} disabled={!has} />
        <Small icon="ListOrdered" label="Page Labels" onClick={launch('pageLabels')} disabled={!has} />
      </Column>
    </Group>
    <Group title="Insert">
      <Item icon="FilePlus" label={'Blank\nPage'} onClick={launch('blankPage')} disabled={!has} title="Insert blank page after current" />
      <Item icon="Stamp" label="Stamp" onClick={launch('stamp')} disabled={!has} />
      <Item icon="Crop" label={'Crop\nPage'} onClick={launch('crop')} disabled={!has} />
      <Item icon="Paperclip" label="Attach" onClick={() => s.setUi({ sidebarVisible: true, sidebarTab: 'attachments' })} disabled={!has} title="Attach a file" />
    </Group>
    <Group title="Organize">
      <Item icon="GitMerge" label={'Merge\nPDFs'} onClick={launch('merge')} />
      <Item icon="Scissors" label={'Split\nPDF'} onClick={launch('split')} disabled={!has} />
      <Item icon="FileOutput" label={'Extract\nPages'} onClick={launch('split')} disabled={!has} title="Extract a page range to a new file" />
      <Item icon="Image" label={'Export\nImages'} onClick={launch('exportImages')} disabled={!has} />
      <Item icon="FileDown" label="Compress" onClick={launch('compress')} disabled={!has} pro />
    </Group>
    <Group title="File">
      <Item icon="Printer" label="Print" onClick={() => printTab(tab)} disabled={!has} title="Print (Ctrl+P)" />
      <Item icon="Info" label="Properties" onClick={() => s.openSheet('properties')} disabled={!has} />
      <Item icon="Save" label={'Save\nAs'} onClick={() => s.saveTab(tab.id, { as: true })} disabled={!has} />
    </Group>
  </>;
}

function ConvertTab() {
  const tab = useActive();
  const has = !!tab?.pdf;
  return <>
    <Group title="Documents">
      <Item icon="ArrowLeftRight" label={'Convert\nDocuments'} onClick={launch('convert')} pro title="Office ↔ PDF (Word, Excel, PowerPoint, ODF, EPUB)" />
    </Group>
    <Group title="From PDF">
      <Item icon="FileType" label={'PDF to\nWord'} onClick={launch('convert')} disabled={!has} pro title="Convert this PDF to Word with LibreOffice" />
      <Item icon="FileText" label={'Export\nto Word'} onClick={launch('wordExport')} disabled={!has} pro title="Export PDF text as Word/RTF/Markdown/HTML" />
      <Item icon="Image" label={'PDF to\nImages'} onClick={launch('exportImages')} disabled={!has} />
      <Item icon="ImagePlus" label={'Extract\nImages'} onClick={launch('extractImages')} disabled={!has} />
    </Group>
    <Group title="To PDF">
      <Item icon="Images" label={'Images\nto PDF'} onClick={launch('imagesToPdf')} />
      <Item icon="Globe" label={'Webpage\nto PDF'} onClick={launch('webpage')} />
      <Item icon="FileText" label={'Markdown\nto PDF'} onClick={launch('markdown')} />
      <Item icon="ScanLine" label={'From\nScanner'} onClick={launch('scanner')} title="Scan pages from a flatbed or document-feeder scanner" />
      <Item icon="Camera" label={'Scan\nto PDF'} onClick={launch('camera')} title="Photograph pages with a camera" />
    </Group>
    <Group title="Images">
      <Item icon="ImageDown" label={'Convert\nImages'} onClick={launch('imageConvert')} title="HEIC/WEBP/PNG/JPG/TIFF" />
    </Group>
  </>;
}

function ToolsTab() {
  const tab = useActive();
  const has = !!tab?.pdf;
  const P = (id) => !!proOf(id);
  return <>
    <Group title="Create">
      <Item icon="Images" label={'Images\nto PDF'} onClick={launch('imagesToPdf')} />
      <Item icon="Globe" label={'Webpage\nto PDF'} onClick={launch('webpage')} />
      <Item icon="FileText" label={'Markdown\nto PDF'} onClick={launch('markdown')} />
      <Item icon="Layers" label={'PDF\nOverlay'} onClick={launch('overlay')} disabled={!has} pro={P('overlay')} />
      <Item icon="FolderArchive" label="Portfolio" onClick={launch('portfolio')} pro={P('portfolio')} title="Bundle files of any type into one PDF" />
    </Group>
    <Group title="Pages">
      <Item icon="AlignVerticalSpaceAround" label={'Header &\nFooter'} onClick={launch('headerFooter')} disabled={!has} pro={P('headerFooter')} />
      <Item icon="Hash" label={'Bates\nNumbering'} onClick={launch('bates')} pro={P('bates')} title="Sequential legal numbering across a document or a whole set" />
      <Item icon="LayoutGrid" label={'Layout\nN-up'} onClick={launch('pageLayout')} disabled={!has} pro={P('pageLayout')} />
      <Item icon="BadgeCheck" label="Flatten" onClick={flattenActive} disabled={!has} />
    </Group>
    <Group title="Document">
      <Item icon="Info" label="Metadata" onClick={launch('metadata')} disabled={!has} />
      <Item icon="ListTree" label="Bookmarks" onClick={launch('bookmarks')} disabled={!has} />
      <Item icon="ClipboardCheck" label={'Fill\nForm'} onClick={launch('formFill')} disabled={!has} />
    </Group>
    <Group title="Optimize">
      <Item icon="FileDown" label="Compress" onClick={launch('compress')} disabled={!has} pro />
      <Item icon="Zap" label={'Web\nOptimize'} onClick={launch('webOptimize')} disabled={!has} pro />
      <Item icon="Wrench" label={'Repair\nPDF'} onClick={launch('repair')} pro />
      <Column>
        <Small icon="PieChart" label="Space usage" onClick={launch('spaceAudit')} disabled={!has} />
        <Small icon="ListChecks" label="Action recipes" onClick={launch('recipes')} pro={!!proOf('recipes')} />
      </Column>
    </Group>
    <Group title="Standards">
      <Item icon="ClipboardCheck" label="Preflight" onClick={launch('preflight')} disabled={!has} pro={P('preflight')} title="Check fonts, image resolution, colour and scripts for print, archive or screen" />
      <Item icon="Archive" label={'PDF/A'} onClick={launch('pdfa')} disabled={!has} pro={P('pdfa')} title="Convert for long-term archiving (PDF/A-2b or 3b)" />
    </Group>
    <Group title="Utilities">
      <Item icon="ImageDown" label={'Convert\nImages'} onClick={launch('imageConvert')} />
      <Item icon="QrCode" label={'QR\nCode'} onClick={launch('qr')} />
      <Item icon="KeyRound" label="Password" onClick={launch('passwordGen')} />
    </Group>
    <Group title="Analyze">
      <Item icon="ScanText" label="OCR" onClick={launch('ocr')} disabled={!has} pro />
      <Item icon="ImagePlus" label={'Extract\nImages'} onClick={launch('extractImages')} disabled={!has} />
      <Item icon="ClipboardList" label={'Annot.\nSummary'} onClick={launch('annotSummary')} disabled={!has} />
      <Item icon="Accessibility" label={'Accessi-\nbility'} onClick={launch('accessibility')} disabled={!has} pro={P('accessibility')} title="Check against PDF/UA and WCAG, tag the document and add alternative text" />
      <Item icon="FileType" label={'Export\nto Word'} onClick={launch('wordExport')} disabled={!has} pro />
    </Group>
    <Group title="Compare">
      <Item icon="Columns2" label={'Compare\nPDFs'} onClick={launch('compare')} disabled={!has} pro />
    </Group>
    <Group title="Batch">
      <Item icon="Cog" label={'Batch\nProcess'} onClick={launch('batch')} pro />
    </Group>
  </>;
}

function FormTab() {
  const s = useActions('ui', 'setTool', 'setFieldType', 'openSheet', 'undo', 'saveTab');
  const tab = useActive();
  const has = !!tab?.pdf;
  const ui = s.ui;
  const pending = tab?.annots?.filter((a) => a.type === 'field') || [];
  return <>
    <Group title="Add Fields">
      {FIELD_TYPES.map(([id, label, icon]) => (
        <Item key={id} icon={icon} label={label.replace(' ', '\n')} disabled={!has}
          active={ui.tool === 'field' && ui.fieldType === id}
          onClick={() => (ui.tool === 'field' && ui.fieldType === id ? s.setTool('hand') : s.setFieldType(id))}
          title={`Drag on the page to place a ${label.toLowerCase()}`} />
      ))}
    </Group>
    <Group title="Manage">
      <Item icon="ListChecks" label={'Field\nList'} onClick={() => s.openSheet('formDesigner')} disabled={!has}
        badge={pending.length || undefined} title="Rename fields, edit properties and set the tab order" />
      <Item icon="WandSparkles" label={'Detect\nFields'} onClick={() => s.openSheet('formDesigner', { detect: true })} disabled={!has}
        title="Find fill-in lines on a flat form and turn them into fields" />
      <Item icon="ClipboardCheck" label={'Fill\nForm'} onClick={launch('formFill')} disabled={!has} />
    </Group>
    <Group title="Finish">
      <Item icon="Undo2" label="Undo" onClick={s.undo} disabled={!has || !tab.undo.length} title="Undo (Ctrl+Z)" />
      <Item icon="Save" label={'Apply &\nSave'} onClick={() => s.saveTab(tab.id)} disabled={!has} active={has && pending.length > 0}
        title="Write the fields into the document and save" />
      <Item icon="BadgeCheck" label={'Flatten\nForm'} onClick={() => pageOp('Flatten form', (b) => ops.flattenForms(b))} disabled={!has}
        title="Make every field non-editable, burning the values into the page" />
    </Group>
    {pending.length > 0 && <Group title="Pending">
      <div className="rb-note"><Icon name="Info" size={13} /><span>{pending.length} field{pending.length === 1 ? '' : 's'} drawn but not written yet — save to apply.</span></div>
    </Group>}
  </>;
}

function ProtectTab() {
  const s = useActions('ui', 'setTool', 'toast', 'openSheet');
  const tab = useActive();
  const has = !!tab?.pdf;
  const marks = tab?.annots?.filter((a) => a.type === 'redact').length || 0;
  return <>
    <Group title="Security">
      <Item icon="PenLine" label="Sign" onClick={launch('signature')} disabled={!has} title="Draw or place a handwritten signature image" />
      <Item icon="ShieldCheck" label={'Digital\nSignature'} onClick={launch('digitalSign')} disabled={!has} pro title="Sign with a certificate so recipients can verify the document (PAdES)" />
      <Item icon="ShieldQuestion" label={'Verify\nSignatures'} onClick={launch('verifySignatures')} disabled={!has} title="Check existing signatures and whether the document changed since signing" />
      <Item icon="LockKeyhole" label="Encrypt" onClick={launch('encrypt')} disabled={!has} pro title="Password-protect & encrypt (AES-256)" />
      <Item icon="LockKeyholeOpen" label="Unlock" onClick={launch('unlock')} disabled={!has} title="Remove password protection" />
    </Group>
    <Group title="Redact">
      <Item icon="EyeOff" label={'Mark for\nRedaction'} active={s.ui.tool === 'redact'} onClick={() => s.setTool('redact')} disabled={!has} title="Drag over the content you want removed" badge={marks || undefined} />
      <Item icon="ScanSearch" label={'Find &\nRedact'} onClick={launch('searchRedact')} disabled={!has} title="Find text or patterns — emails, SSNs, card numbers — and mark every occurrence" />
      <Item icon="ShieldCheck" label={'Apply\nRedactions'} onClick={() => { if (!marks) return s.toast('Nothing marked for redaction yet', { error: true }); s.openSheet('applyRedactions'); }} disabled={!has} title="Permanently remove the marked content" />
    </Group>
    <Group title="Metadata">
      <Item icon="Eraser" label={'Strip\nMetadata'} onClick={() => pageOp('Remove metadata', (b) => ops.stripMetadata(b))} disabled={!has} title="Remove title, author, keywords and XMP" />
      <Item icon="BadgeCheck" label="Flatten" onClick={flattenActive} disabled={!has} />
    </Group>
  </>;
}

function AITab() {
  const s = useActions('settings', 'ui', 'requirePro', 'openSheet');
  const tab = useActive();
  const has = !!tab?.pdf;
  const ai = s.settings.ai;
  const [ready, setReady] = React.useState(null);
  React.useEffect(() => { let c = false; window.pdfEditor.secretHas(`ai:${ai.provider}`).then((h) => !c && setReady(h || ai.provider === 'ollama' || (ai.provider === 'custom' && !ai.customRequiresKey))); return () => { c = true; }; }, [ai.provider, ai.customRequiresKey, s.ui.sheet]);
  const quick = (prompt) => s.requirePro('aiAssistant', () => s.openSheet('aiAssistant', { prompt }));
  return <>
    <Group title="Assistant">
      <Item icon="Sparkles" label={'Open\nAssistant'} onClick={launch('aiAssistant')} disabled={!has} pro title="Chat about the open document (Ctrl+Alt+A)" />
      <Item icon="WandSparkles" label={'AI\nTools'} onClick={launch('aiTools')} disabled={!has} pro title="Summarise, translate, extract… (Ctrl+Alt+T)" />
    </Group>
    <Group title="Quick Actions">
      <Column>
        <Small icon="AlignLeft" label="Summarise page" onClick={() => quick(`Summarise page ${tab?.page} in 3-4 sentences.`)} disabled={!has} />
        <Small icon="List" label="Key points" onClick={() => quick('List the 5 key points from this page as bullet points.')} disabled={!has} />
        <Small icon="Globe" label="Translate to English" onClick={() => quick('Translate the text on this page to English.')} disabled={!has} />
      </Column>
    </Group>
    <Group title="Settings">
      <div className="rb-ai-settings">
        <div className="rb-ai-row"><span className={`dot ${ready ? 'ok' : 'warn'}`} /><span>{ready == null ? '…' : ready ? `${ai.provider} · ${ai.model}` : 'API key not set'}</span></div>
        <button className="btn btn-sm" onClick={() => s.openSheet('aiSettings')}><Icon name="Settings2" size={13} /> Configure provider…</button>
      </div>
    </Group>
  </>;
}
