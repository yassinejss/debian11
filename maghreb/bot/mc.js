const mineflayer = require('mineflayer');
const EventEmitter = require('events');
const { extractItems, strip, flatten } = require('./gui');
const { parseCoords } = require('./coords');
const { parseMoney } = require('./format');
const { parseTabEntry, matchRankIndex } = require('./tab');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GAMEMODES = ['Survival', 'Creative', 'Adventure', 'Spectator'];

class McBot extends EventEmitter {
  constructor(cfg) {
    super();
    this.cfg = cfg;
    this.bot = null;
    this.state = 'offline'; // offline | connecting | joining | afk
    this.ready = false;
    this.manualStop = false;
    this.attempts = 0;
    this.startedAt = null;
    this.reconnectTimer = null;
    this.antiAfkTimer = null;
  }

  log(m) { this.emit('log', m); }

  start() {
    if (this.bot) return false;
    clearTimeout(this.reconnectTimer);
    this.manualStop = false;
    this.state = 'connecting';
    this.log(`Connecting to ${this.cfg.host}:${this.cfg.port} as ${this.cfg.username}...`);

    const bot = mineflayer.createBot({
      host: this.cfg.host,
      port: this.cfg.port,
      username: this.cfg.username,
      version: this.cfg.version || false,
      auth: 'offline',
      hideErrors: true,
    });
    this.bot = bot;
    let sequenceStarted = false;

    bot.on('spawn', () => {
      if (sequenceStarted) return;
      sequenceStarted = true;
      this.ready = true;
      this.attempts = 0;
      this.startedAt = Date.now();
      this.joinGrace = Date.now() + 10000;
      this.state = 'joining';
      this.log('Spawned in. Running join sequence.');
      this.runJoinSequence(bot).catch((e) => this.log('Join sequence error: ' + e.message));
    });

    bot.on('messagestr', (msg) => {
      if (!msg || !msg.trim()) return;
      this.emit('chat', msg);
      if (this.cfg.autoRegister && /\/register/i.test(msg) && this.cfg.password) {
        bot.chat(`/register ${this.cfg.password} ${this.cfg.password}`);
      }
    });

    bot.on('kicked', (reason) => {
      let text = reason;
      try { text = typeof reason === 'string' ? reason : JSON.stringify(reason); } catch {}
      this.log('Kicked: ' + String(text).slice(0, 300));
    });
    bot.on('error', (err) => this.log('Error: ' + (err && err.message)));

    bot.on('playerJoined', (p) => {
      if (!p || p.username === bot.username) return;
      const quiet = !this.joinGrace || Date.now() < this.joinGrace;
      this.cfg.store?.markJoin(p.username, quiet);
      if (!quiet) this.emit('join', p.username);
    });
    bot.on('playerLeft', (p) => {
      if (!p || p.username === bot.username) return;
      this.cfg.store?.markLeave(p.username);
      if (this.joinGrace && Date.now() >= this.joinGrace) this.emit('leave', p.username);
    });

    bot.on('end', (reason) => {
      if (this.bot !== bot) return;
      try { Object.keys(bot.players || {}).forEach((n) => n !== bot.username && this.cfg.store?.markLeave(n)); } catch {}
      if (this.ztpWanted && this.ztpRunning) {
        this.ztpDelay = Math.min((this.ztpDelay || 500) + 250, 2000);
        this.log(`ztp was running when disconnected -> will resume after rejoin with ${this.ztpDelay}ms delay.`);
      }
      this.bot = null;
      this.ready = false;
      this.state = 'offline';
      clearInterval(this.antiAfkTimer);
      clearInterval(this.staffTimer);
      this.log('Disconnected: ' + reason);
      this.emit('disconnect', reason);
      if (!this.manualStop) {
        this.attempts++;
        const delay = Math.min(this.cfg.reconnectDelay * this.attempts, 120000);
        this.log(`Reconnecting in ${Math.round(delay / 1000)}s...`);
        this.reconnectTimer = setTimeout(() => this.start(), delay);
      }
    });
    return true;
  }

  async runJoinSequence(bot) {
    const alive = () => this.bot === bot;
    await sleep(this.cfg.loginDelay);
    if (!alive()) return;
    if (this.cfg.password) { bot.chat(`/login ${this.cfg.password}`); this.log('Sent /login'); }
    await sleep(this.cfg.smpDelay);
    if (!alive()) return;
    bot.chat(this.cfg.smpCommand || '/smp'); this.log('Sent /smp');
    await sleep(this.cfg.afkDelay);
    if (!alive()) return;
    bot.chat(this.cfg.afkCommand || '/afk'); this.log('Sent AFK command'); if (this.cfg.areaCommand) { await sleep(3000); if (!alive()) return; bot.chat(this.cfg.areaCommand); this.log('Sent area command'); }
    this.state = 'afk';
    this.emit('ready');
    if (this.ztpWanted) {
      setTimeout(() => { if (alive() && this.ztpWanted) { this.log('Resuming ztp on ' + this.ztpName); this.ztpLoop(); } }, 3000);
    }
    clearInterval(this.staffTimer);
    this.staffTimer = setInterval(() => { try { this.recordStaff(); } catch {} }, 60000);
    setTimeout(() => { try { this.recordStaff(); } catch {} }, 8000);

    if (this.cfg.antiAfkMove) {
      clearInterval(this.antiAfkTimer);
      this.antiAfkTimer = setInterval(() => {
        if (!alive() || this.builderBusy) return; // the schematic builder controls the camera while building
        bot.look(bot.entity.yaw + (Math.random() - 0.5) * 0.4, bot.entity.pitch, true).catch(() => {});
      }, 30000);
    }
  }

  stop() {
    this.manualStop = true;
    this.ztpWanted = false;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.antiAfkTimer);
    if (!this.bot) { this.state = 'offline'; return false; }
    try { this.bot.quit('Stopped by admin'); } catch {}
    return true;
  }

  async restart() {
    this.stop();
    await sleep(2500);
    if (this.bot) { try { this.bot.end(); } catch {} this.bot = null; }
    this.ready = false;
    return this.start();
  }

  chat(text) {
    if (!this.bot || !this.ready) throw new Error('Bot is not in the server.');
    this.bot.chat(text);
  }

  // Send a command/chat and collect server replies for waitMs.
  async run(text, waitMs = 2500) {
    if (!this.bot || !this.ready) throw new Error('Bot is not in the server.');
    const lines = [];
    const h = (m) => lines.push(m);
    this.on('chat', h);
    this.bot.chat(text);
    await sleep(waitMs);
    this.off('chat', h);
    return lines;
  }

  findPlayer(name) {
    if (!this.bot) return null;
    const key = Object.keys(this.bot.players).find((k) => k.toLowerCase() === String(name).toLowerCase());
    return key ? this.bot.players[key] : null;
  }

  listPlayers() {
    if (!this.bot) return [];
    return Object.values(this.bot.players).map((p) => p.username).sort((a, b) => a.localeCompare(b));
  }

  info() {
    const b = this.bot;
    const base = { state: this.state, host: this.cfg.host, username: this.cfg.username };
    if (!b || !this.ready) return base;
    return {
      ...base,
      health: b.health,
      food: b.food,
      pos: b.entity ? b.entity.position : null,
      dimension: b.game ? b.game.dimension : null,
      gamemode: b.game ? b.game.gameMode : null,
      playersOnline: Object.keys(b.players).length,
      uptimeMs: this.startedAt ? Date.now() - this.startedAt : 0,
    };
  }

  // All players in the tab list with parsed rank prefix + color.
  tabEntries() {
    if (!this.bot) return [];
    return Object.values(this.bot.players)
      .filter((p) => p.username !== this.bot.username)
      .map((p) => {
        const team = (this.bot.teamMap && this.bot.teamMap[p.username]) || null;
        const info = parseTabEntry(p.username, p.displayName, team && team.prefix, team && team.suffix);
        return { name: p.username, ping: p.ping, team: team ? (team.team || team.name || '') : '', ...info };
      });
  }

  // Online staff = tab entries whose rank prefix matches STAFF_RANKS (ordered by that list).
  staff() {
    const kws = this.cfg.staffRanks || [];
    return this.tabEntries()
      .map((e) => ({ ...e, idx: matchRankIndex(e.prefixText, kws) }))
      .filter((e) => e.idx >= 0)
      .sort((a, b) => a.idx - b.idx || a.name.localeCompare(b.name));
  }

  recordStaff() {
    if (!this.ready) return;
    for (const s of this.staff()) this.cfg.store?.setStaff(s.name, s.rank, s.color, s.idx);
  }

  // Send a private message to every online player, one by one (rate-limited to avoid spam kicks).
  async announce(text, progress) {
    if (!this.bot || !this.ready) throw new Error('Bot is not in the server.');
    if (this.annRunning) throw new Error('An announcement is already running.');
    const template = this.cfg.annCommand || '/msg {player} {text}';
    const delay = Math.max(600, this.cfg.annDelay || 1500);
    const targets = Object.keys(this.bot.players).filter((n) => n !== this.bot.username);
    this.annRunning = true;
    this.annCancel = false;
    let sent = 0;
    try {
      if (progress) await progress(targets.length, Math.ceil((targets.length * delay) / 1000));
      for (const n of targets) {
        if (this.annCancel || !this.ready || !this.bot) break;
        if (!this.bot.players[n]) continue;
        this.bot.chat(template.replace('{player}', n).replace('{text}', text));
        sent++;
        await sleep(delay);
      }
    } finally { this.annRunning = false; }
    return { sent, total: targets.length, cancelled: !!this.annCancel };
  }

  // /tpa <name> + /tpacancel loop: 4 rounds, delay between each command, 1s pause after 4 rounds, repeat until ztpstop.
  // Survives kicks/disconnects: it resumes after the bot rejoins, and slows down a little each time the server kicks the bot.
  startZtp(name) {
    if (!this.bot || !this.ready) throw new Error('Bot is not in the server.');
    if (this.ztpWanted) throw new Error('ztp is already running. Use ztpstop first.');
    this.ztpWanted = true;
    this.ztpName = name;
    this.ztpDelay = this.cfg.ztpDelay || 500;
    this.ztpLoop();
  }

  ztpLoop() {
    if (this.ztpRunning || !this.ztpWanted) return;
    const bot = this.bot;
    if (!bot || !this.ready) return;
    this.ztpRunning = true;
    const ok = () => this.ztpWanted && this.bot === bot && this.ready;
    const say = (t) => { try { bot.chat(t); } catch (e) { this.log('ztp chat error: ' + e.message); } };
    (async () => {
      try {
        while (ok()) {
          for (let i = 0; i < 4 && ok(); i++) {
            say(`/tpahere ${this.ztpName}`);
            await sleep(this.ztpDelay);
            if (!ok()) break;
            say('/tpacancel');
            await sleep(this.ztpDelay);
          }
          if (ok()) await sleep(this.cfg.ztpPause || 1000);
        }
      } catch (e) { this.log('ztp error: ' + e.message); }
      finally { this.ztpRunning = false; }
    })();
  }

  stopZtp() {
    const was = !!this.ztpWanted;
    this.ztpWanted = false;
    return was;
  }

  myPing() { return this.bot && this.bot.player ? this.bot.player.ping : null; }

  nearby() {
    if (!this.bot || !this.ready || !this.bot.entity) return [];
    const me = this.bot.entity.position;
    return Object.values(this.bot.players)
      .filter((p) => p.entity && p.username !== this.bot.username)
      .map((p) => ({
        name: p.username,
        distance: Math.round(me.distanceTo(p.entity.position)),
        pos: { x: Math.round(p.entity.position.x), y: Math.round(p.entity.position.y), z: Math.round(p.entity.position.z) },
      }))
      .sort((a, b) => a.distance - b.distance);
  }

  async tps() {
    return this.run(this.cfg.tpsCommand || '/tps', 2500);
  }

  // Locate a player. Method 1: bot can see them (render distance). Method 2: a server command (LOCATE_COMMAND).
  async locate(name) {
    const out = this.basic(name);
    out.method = null;
    if (out.pos) {
      out.method = 'bot-view';
      out.world = this.bot.game ? this.bot.game.dimension : null;
      return out;
    }
    if (this.cfg.locateCommand && this.ready) {
      const g = await this.openGui(this.cfg.locateCommand.replace('{player}', name), { timeout: 4000 }).catch(() => null);
      if (g) {
        const lines = [...g.chat];
        for (const it of g.items || []) { if (it.name) lines.push(it.name); lines.push(...it.lore); }
        out.raw = lines.slice(0, 12);
        const c = parseCoords(lines);
        if (c) {
          out.pos = { x: c.x, y: c.y, z: c.z };
          out.world = c.world;
          out.method = 'command';
        }
      }
    }
    return out;
  }

  basic(name) {
    const p = this.findPlayer(name);
    const out = { name, online: !!p };
    if (p) {
      out.username = p.username;
      out.ping = p.ping;
      out.gamemode = GAMEMODES[p.gamemode] || String(p.gamemode);
      if (p.entity && this.bot.entity) {
        const e = p.entity.position;
        out.pos = { x: Math.round(e.x), y: Math.round(e.y), z: Math.round(e.z) };
        out.distance = Math.round(this.bot.entity.position.distanceTo(p.entity.position));
      }
    }
    return out;
  }

  // Run a command that opens a chest GUI, read every item (name + lore), close it.
  openGui(command, opts = {}) {
    this.guiLock = (this.guiLock || Promise.resolve()).catch(() => {}).then(() => this._openGui(command, opts));
    return this.guiLock;
  }

  async _openGui(command, { timeout = 8000, raw = false } = {}) {
    const bot = this.bot;
    if (!bot || !this.ready) throw new Error('Bot is not in the server.');
    const chatLines = [];
    const ch = (m) => chatLines.push(m);
    this.on('chat', ch);
    try {
      const winPromise = new Promise((resolve) => {
        const h = (w) => { clearTimeout(t); resolve(w); };
        const t = setTimeout(() => { bot.removeListener('windowOpen', h); resolve(null); }, timeout);
        bot.once('windowOpen', h);
      });
      this.log(`GUI: running ${command}`);
      bot.chat(command);
      const win = await winPromise;
      if (!win) {
        this.log('GUI: no window opened. Chat reply: ' + (chatLines.join(' | ').slice(0, 200) || '(none)'));
        return { opened: false, chat: chatLines, items: [] };
      }
      // wait until the server finished filling the slots
      let items = [];
      let last = '';
      let stable = 0;
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        await sleep(500);
        items = extractItems(win, raw);
        const sig = items.map((i) => i.slot + i.name + i.lore.join('')).join('|');
        const hasText = items.some((i) => i.name || i.lore.length);
        if (hasText && sig === last) { stable++; if (stable >= 1) break; } else stable = 0;
        last = sig;
      }
      let title = '';
      try { title = strip(flatten(win.title)); } catch {}
      this.log(`GUI: opened "${title}" with ${items.length} items (${items.filter((i) => i.name || i.lore.length).length} readable)`);
      try { bot.closeWindow(win); } catch {}
      await sleep(300);
      return { opened: true, title, items, chat: chatLines };
    } finally {
      this.off('chat', ch);
    }
  }

  async stats(name) {
    const out = this.basic(name);
    if (this.cfg.statsCommand && this.ready) {
      try { out.gui = await this.openGui(this.cfg.statsCommand.replace('{player}', name)); }
      catch (e) { out.guiError = e.message; }
    }
    // optional: exact balance from a plugin command (e.g. /bal {player}) instead of the rounded GUI value
    if (this.cfg.moneyCommand && this.ready && out.gui && out.gui.opened) {
      try { out.exactMoney = parseMoney(await this.run(this.cfg.moneyCommand.replace('{player}', name), 2500)); } catch {}
    }
    return out;
  }

  async find(name) {
    const out = this.basic(name);
    if (this.cfg.findCommand && this.ready) {
      try { out.findExtra = await this.run(this.cfg.findCommand.replace('{player}', name), 3000); } catch {}
    }
    return out;
  }
}

module.exports = McBot;
