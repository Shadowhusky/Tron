/* The app's own stylesheets with sample content. Nothing here is a second design. */
const state = location.hash.slice(1)
const look = new URLSearchParams(location.search).get('look') ?? 'dark'
const phone = matchMedia('(max-width: 599px)').matches
document.documentElement.className = { light: 'light', colour: 'dark modern' }[look] ?? 'dark'
for (const href of ['kit.css', ...['tokens', 'shell', 'controls', 'sidebar', 'pane', 'fields', 'settings', 'box', 'thread'].map((n) => `../../../../src/styles/${n}.css`), 'new.css'])
  document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href }))

const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`
const iconButton = (name, label, more = '') => `<button type="button" class="icon-button" aria-label="${label}" title="${label}" ${more}>${icon(name)}</button>`
const text = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const RETURN = '<svg class="return-sign" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 3v4.5a2 2 0 0 1-2 2H3m3-3-3 3 3 3"/></svg>'
const MARK = '<svg viewBox="0 0 1024 1024" fill="none" stroke="currentColor" stroke-width="58" stroke-linejoin="round" stroke-linecap="round" aria-label="Tron"><path d="M293 32 228 140 182 482 113 717 405 944 468 974H557L618 944 912 717 842 482 796 140 733 32 588 254H438Z"/><path d="M182 482 400 560 512 320 624 560 842 482M512 820V944"/></svg>'

const key = ({ word = '', strong = false, more = true } = {}) =>
  `<span class="key" ${strong ? 'data-strong' : word ? '' : 'data-quiet'}><button type="button" class="key-main">${word ? `<span>${word}</span>` : ''}${RETURN}</button>${more ? `<button type="button" class="key-more" aria-label="Change what the key does">${icon('chevron-down')}</button>` : ''}</span>`

/** The box. `typed` is what somebody wrote, `hint` what stands there before. */
const box = ({ chips = [], note = '', hint = '', tab = false, mono = false, typed = '', does, model = 'qwen3-coder', machine = 'This Mac' } = {}) => `
  <div class="box-inner">
    ${note}
    ${chips.length ? `<div class="attachments">${chips.map((c) => `<span class="attachment">${icon(c.icon ?? 'file-text')}${c.label}<button type="button" aria-label="Remove ${c.label}">${icon('x')}</button></span>`).join('')}</div>` : ''}
    <div class="box-fields">
      <div class="composer" ${mono && typed ? 'data-command' : ''}>
        ${typed ? `<div style="color:var(--ink)">${typed}</div>` : `<div class="composer-hint"><span ${mono ? 'class="font-mono" style="font-size:16px"' : ''}>${hint}</span>${tab ? '<kbd>Tab</kbd>' : ''}</div>`}
      </div>
      <div class="box-row">
        <button type="button" class="icon-button box-add" aria-label="Add something">${icon('plus')}</button>
        <button type="button" class="box-machine"><i class="dot"></i><span>${machine}</span></button>
        <span class="box-end"><button type="button" class="box-model"><span>${model}</span></button><button type="button" class="context-ring" aria-label="12% of the context is used"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="6" stroke-dasharray="4.5 38"/></svg></button>${key(does)}</span>
      </div>
    </div>
  </div>`

const sidebar = (body) => `<div class="sidebar-dock"><nav class="sidebar">${body}<div class="sidebar-foot"><button type="button" class="connect-machine">Connect a machine</button>${iconButton('settings', 'Settings')}</div></nav></div>`
const sessions = (rows) => `
  <div class="sidebar-head">${iconButton('search', 'Search')}${iconButton('layout-grid', 'See every session')}${iconButton('plus', 'New')}</div>
  <div class="sidebar-list"><section class="machine" data-line="green"><header><i class="dot"></i><h2>This Mac</h2></header><ul>
    ${rows.map(([name, note = '', here]) => `<li class="session"><div class="session-row" ${here ? 'data-here' : ''}><span class="session-state"></span><button type="button" class="session-open"><span>${name}</span></button><span class="session-note">${note}</span></div></li>`).join('')}
  </ul></section></div>`

/** A session: the terminal, one sheet beside it, and the box below both. */
const workspace = ({ rows, name, path, branch, tools = '', terminal, sheet, bottom, foot = 100 }) => `
  <div class="app" data-line="green" data-sidebar="${phone ? 'drawer' : 'docked'}">
    ${phone ? '' : sidebar(sessions(rows))}
    <main class="workspace"><div class="terminal-pane" data-line="green" data-layout="${phone ? 'single' : 'beside'}" data-open style="--foot:${foot}px">
      <div class="sheets">
        <header class="pane-head">${phone ? iconButton('menu', 'Sessions', 'style="margin-left:-8px;margin-right:4px"') : ''}<b class="pane-name">${name}</b><span class="pane-detail"><button type="button" class="pane-path"><bdi>${path}</bdi></button>${branch}</span><span class="pane-tools">${tools}</span></header>
        ${phone ? '' : `<section class="sheet" data-sheet="terminal"><div class="terminal-area"><pre class="term">${terminal}</pre></div></section><div class="divider" data-divider="x"></div>`}
        <section class="sheet" data-sheet="thread">${sheet}</section>
      </div>
      <section class="box" style="height:${foot - 8}px">${bottom}</section>
    </div></main>
  </div>`

const SECTIONS = ['Models', 'Agent', 'Tools', 'Appearance', 'Machines', 'Remote access', 'Shortcuts', 'Updates', 'Storage']
const settings = (here, intro, body) => `
  <div class="app" data-line="green" data-sidebar="${phone ? 'drawer' : 'docked'}">
    ${phone ? '' : sidebar(`<div class="settings-nav" style="padding-top:54px"><button type="button" class="settings-back">${icon('chevron-left')}Settings</button>${SECTIONS.map((s) => `<button type="button" ${s === here ? 'aria-current="page"' : ''}>${s}</button>`).join('')}</div>`)}
    <main class="workspace"><section class="pane settings" ${phone ? 'data-compact' : ''}>
      ${phone ? `<header class="pane-head">${iconButton('chevron-left', 'Settings', 'style="margin-left:-12px"')}<b class="pane-name">Settings</b></header>` : ''}
      <div class="settings-scroll"><div class="settings-body"><header class="settings-title"><h1>${here}</h1><p>${intro}</p></header>${body}</div></div>
    </section></main>
  </div>`
const switchRow = (label, note, on) => `<button type="button" role="switch" class="setting" aria-checked="${on}"><span class="setting-text"><b>${label}</b><small>${note}</small></span><span class="switch"></span></button>`
const select = (value) => `<button type="button" class="select"><span class="select-value"><span data-shown>${value}</span></span>${icon('chevron-down')}</button>`
const draw = (html) => { document.body.innerHTML = html }
