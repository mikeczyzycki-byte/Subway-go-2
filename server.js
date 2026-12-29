const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || 'moje-tajne-haslo-123'; // Zmień na własne!

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname)); // Udostępnia admin.html oraz grę

const CONFIG_FILE = path.join(__dirname, 'config.json');
const PLAYERS_FILE = path.join(__dirname, 'players.json');

// Domyślne dane, jeśli pliki JSON jeszcze nie istnieją
if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify({
        flash: [],
        daily: [25, 35, 50, 60, 75, 100, 200],
        message: 'Witaj w Subway GO!'
    }, null, 2));
}
if (!fs.existsSync(PLAYERS_FILE)) {
    fs.writeFileSync(PLAYERS_FILE, JSON.stringify([
        { nick: 'Gracz1', boardLvl: 3, cash: 1500, cards: 12, dice: 50, banned: false, bannedUntil: null, banDays: 0, inbox: [] },
        { nick: 'Gracz2', boardLvl: 5, cash: 8400, cards: 45, dice: 20, banned: false, bannedUntil: null, banDays: 0, inbox: [] }
    ], null, 2));
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2));

function checkBanStatus(p) {
    if (!p) return { isBanned: false };
    if (p.banned && p.bannedUntil) {
        const untilMs = new Date(p.bannedUntil).getTime();
        if (Date.now() >= untilMs) {
            // Czas blokady minął – automatyczne zdjęcie
            p.banned = false;
            p.bannedUntil = null;
            p.banDays = 0;
            return { isBanned: false, expired: true };
        }
        return {
            isBanned: true,
            bannedUntil: p.bannedUntil,
            banDays: p.banDays || 0,
            remainingMs: untilMs - Date.now()
        };
    }
    if (p.banned) {
        return { isBanned: true, bannedUntil: null, banDays: p.banDays || 0, remainingMs: null };
    }
    return { isBanned: false };
}

function checkAuth(req, res, next) {
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${ADMIN_KEY}`) {
        return res.status(401).json({ error: 'Złe hasło (ADMIN_KEY)' });
    }
    next();
}

// 1. Pobieranie konfiguracji
app.get('/api/config', (req, res) => {
    res.json({ config: readJson(CONFIG_FILE) });
});

// 2. Zapisywanie konfiguracji z panelu admina
app.post('/api/admin/config', checkAuth, (req, res) => {
    if (!req.body.config) return res.status(400).json({ error: 'Brak danych' });
    writeJson(CONFIG_FILE, req.body.config);
    res.json({ ok: true });
});

// 3. Lista graczy
app.get('/api/admin/players', checkAuth, (req, res) => {
    const players = readJson(PLAYERS_FILE);
    let changed = false;
    players.forEach(p => {
        if (checkBanStatus(p).expired) changed = true;
    });
    if (changed) writeJson(PLAYERS_FILE, players);
    res.json({ players });
});

// 4. Wysyłanie kości/kasy/wiadomości graczowi (do skrzynki pocztowej)
app.post('/api/admin/gift', checkAuth, (req, res) => {
    const { nick, dice, cash, message } = req.body;
    const diceAmt = Number(dice) || 0;
    const cashAmt = Number(cash) || 0;
    const players = readJson(PLAYERS_FILE);
    const p = players.find(x => x.nick === nick);
    if (!p) return res.status(404).json({ error: 'Nie znaleziono gracza' });
    if (diceAmt) p.dice = (p.dice || 0) + diceAmt;
    if (cashAmt) p.cash = (p.cash || 0) + cashAmt;
    if (!Array.isArray(p.inbox)) p.inbox = [];
    const parts = [];
    if (diceAmt) parts.push(`+${diceAmt} kości`);
    if (cashAmt) parts.push(`+${cashAmt} kasy`);
    p.inbox.push({
        id: 'm_' + Date.now() + '_' + Math.floor(Math.random() * 10000),
        type: 'gift',
        dice: diceAmt,
        cash: cashAmt,
        title: 'Prezent od twórców!',
        message: message || (parts.length ? `Otrzymałeś prezent od twórców: ${parts.join(' oraz ')}!` : 'Wiadomość od twórców!'),
        createdAt: new Date().toISOString()
    });
    writeJson(PLAYERS_FILE, players);
    res.json({ ok: true });
});

// 4b. Prezent / wiadomość dla WSZYSTKICH graczy
app.post('/api/admin/broadcast', checkAuth, (req, res) => {
    const { dice, cash, message } = req.body || {};
    const diceAmt = Number(dice) || 0;
    const cashAmt = Number(cash) || 0;
    const players = readJson(PLAYERS_FILE);
    const parts = [];
    if (diceAmt) parts.push(`+${diceAmt} kości`);
    if (cashAmt) parts.push(`+${cashAmt} kasy`);
    const text = message || (parts.length ? `Prezent od twórców: ${parts.join(' oraz ')}!` : 'Wiadomość od twórców!');
    players.forEach((p, idx) => {
        if (diceAmt) p.dice = (p.dice || 0) + diceAmt;
        if (cashAmt) p.cash = (p.cash || 0) + cashAmt;
        if (!Array.isArray(p.inbox)) p.inbox = [];
        p.inbox.push({
            id: 'm_' + Date.now() + '_' + idx + '_' + Math.floor(Math.random() * 10000),
            type: 'gift',
            dice: diceAmt,
            cash: cashAmt,
            title: 'Wiadomość od twórców!',
            message: text,
            createdAt: new Date().toISOString()
        });
    });
    writeJson(PLAYERS_FILE, players);
    res.json({ ok: true, count: players.length });
});

// 4c. Usuwanie gracza z bazy
app.post('/api/admin/delete', checkAuth, (req, res) => {
    const { nick } = req.body || {};
    const players = readJson(PLAYERS_FILE);
    const next = players.filter(x => x.nick !== nick);
    if (next.length === players.length) return res.status(404).json({ error: 'Nie znaleziono gracza' });
    writeJson(PLAYERS_FILE, next);
    res.json({ ok: true });
});

// 5. Blokowanie czasowe / odblokowywanie gracza
app.post('/api/admin/ban', checkAuth, (req, res) => {
    const { nick, banned, days } = req.body;
    const players = readJson(PLAYERS_FILE);
    const p = players.find(x => x.nick === nick);
    if (!p) return res.status(404).json({ error: 'Nie znaleziono gracza' });
    if (banned) {
        const d = Math.max(1, Number(days) || 1);
        p.banned = true;
        p.banDays = d;
        p.bannedUntil = new Date(Date.now() + d * 24 * 60 * 60 * 1000).toISOString();
    } else {
        p.banned = false;
        p.banDays = 0;
        p.bannedUntil = null;
    }
    writeJson(PLAYERS_FILE, players);
    res.json({ ok: true, banned: p.banned, bannedUntil: p.bannedUntil, banDays: p.banDays });
});

// 6. Obsługa ataku z gry
app.post('/api/attack', (req, res) => {
    const { target, amount, attacker, idx } = req.body || {};
    const players = readJson(PLAYERS_FILE);
    const p = players.find(x => x.nick === target || x.id === target);
    const dmg = Math.max(0, Number(amount) || 0);
    if (p && dmg > 0) {
        p.cash = Math.max(0, (p.cash || 0) - dmg);
        writeJson(PLAYERS_FILE, players);
    }
    res.json({ ok: true, target: target || null, attacker: attacker || null, idx, stolen: dmg });
});

// 7. Czas serwera
app.get('/api/time', (req, res) => {
    res.json({ now: Date.now(), iso: new Date().toISOString() });
});

// 8. Logowanie / automatyczna rejestracja gracza z tokenem (używane przez index.html)
app.post('/api/login', (req, res) => {
    const { nick, pass, password } = req.body || {};
    const cleanNick = String(nick || '').trim();
    if (!cleanNick) return res.status(400).json({ error: 'Brak nicku' });
    const userPass = String(pass !== undefined ? pass : (password || ''));
    const players = readJson(PLAYERS_FILE);
    let p = players.find(x => x.nick.toLowerCase() === cleanNick.toLowerCase());
    if (!p) {
        p = {
            id: 'p_' + Date.now(),
            nick: cleanNick,
            password: userPass,
            token: 'tok_' + cleanNick.toLowerCase().replace(/[^a-z0-9]/g, '') + '_' + Date.now(),
            boardLvl: 1,
            cash: 0,
            cards: 0,
            dice: 50,
            banned: false,
            bannedUntil: null,
            banDays: 0,
            inbox: [],
            save: null
        };
        players.push(p);
        writeJson(PLAYERS_FILE, players);
    } else {
        const ban = checkBanStatus(p);
        if (ban.expired) writeJson(PLAYERS_FILE, players);
        if (ban.isBanned) {
            return res.status(403).json({
                error: 'Konto zawieszone',
                banned: true,
                banDays: ban.banDays,
                bannedUntil: ban.bannedUntil,
                remainingMs: ban.remainingMs
            });
        }
        if (!p.token) {
            p.token = 'tok_' + cleanNick.toLowerCase().replace(/[^a-z0-9]/g, '') + '_' + Date.now();
            writeJson(PLAYERS_FILE, players);
        }
    }
    res.json({ ok: true, token: p.token, player: p });
});

// Helper: znajdź gracza na podstawie nagłówka Authorization
function getPlayerFromReq(req) {
    const auth = req.headers.authorization || '';
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    if (!token) return null;
    const players = readJson(PLAYERS_FILE);
    const p = players.find(x => x.token === token) || null;
    if (p && checkBanStatus(p).expired) {
        writeJson(PLAYERS_FILE, players);
    }
    return p;
}

// 9. Pobieranie zapisu gry (GET /api/save)
app.get('/api/save', (req, res) => {
    const p = getPlayerFromReq(req);
    if (!p) return res.json({ save: null });
    const ban = checkBanStatus(p);
    if (ban.isBanned) {
        return res.status(403).json({ error: 'Konto zawieszone', banned: true, banDays: ban.banDays, bannedUntil: ban.bannedUntil });
    }
    res.json({ ok: true, save: p.save || null });
});

// 10. Zapisywanie stanu gry (POST /api/save)
app.post('/api/save', (req, res) => {
    const { save, profile } = req.body || {};
    const players = readJson(PLAYERS_FILE);
    const auth = req.headers.authorization || '';
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    let p = token ? players.find(x => x.token === token) : null;
    if (!p && profile && profile.nick) {
        p = players.find(x => x.nick.toLowerCase() === String(profile.nick).toLowerCase());
    }
    if (p) {
        const ban = checkBanStatus(p);
        if (ban.isBanned) {
            return res.status(403).json({ error: 'Konto zawieszone', banned: true, banDays: ban.banDays, bannedUntil: ban.bannedUntil });
        }
    }
    if (!p) {
        const cleanNick = (profile && profile.nick) ? String(profile.nick).trim() : ('Gracz_' + Math.floor(Math.random() * 1000));
        p = {
            id: 'p_' + Date.now(),
            nick: cleanNick,
            password: '',
            token: token || ('tok_' + Date.now()),
            boardLvl: 1,
            cash: 0,
            cards: 0,
            dice: 50,
            banned: false,
            bannedUntil: null,
            banDays: 0,
            inbox: [],
            save: null
        };
        players.push(p);
    }
    if (save !== undefined) p.save = save;
    if (profile) {
        if (profile.boardLvl !== undefined) p.boardLvl = Number(profile.boardLvl);
        if (profile.cash !== undefined) p.cash = Number(profile.cash);
        if (profile.cards !== undefined) p.cards = Number(profile.cards);
        if (profile.dice !== undefined) p.dice = Number(profile.dice);
    }
    writeJson(PLAYERS_FILE, players);
    res.json({ ok: true });
});

// 11. Lista graczy dla gry (GET /api/players)
app.get('/api/players', (req, res) => {
    const players = readJson(PLAYERS_FILE).map(p => ({
        id: p.id || p.nick,
        nick: p.nick,
        boardLvl: p.boardLvl || 1,
        cash: p.cash || 0,
        cards: p.cards || 0,
        remote: true
    }));
    res.json({ players });
});

// 12. Skrzynka odbiorcza gracza (zgodność ze starym endpointem gry)
app.post('/api/inbox', (req, res) => {
    res.json({ event: null });
});

// 12b. Nowa Skrzynka Pocztowa + sprawdzanie blokady w czasie rzeczywistym
app.get('/api/mail', (req, res) => {
    const p = getPlayerFromReq(req);
    if (!p) return res.json({ items: [], banned: false });
    const ban = checkBanStatus(p);
    if (ban.isBanned) {
        return res.status(403).json({
            banned: true,
            banDays: ban.banDays,
            bannedUntil: ban.bannedUntil,
            remainingMs: ban.remainingMs,
            items: []
        });
    }
    res.json({ banned: false, items: Array.isArray(p.inbox) ? p.inbox : [] });
});

// 12c. Nowa Skrzynka Pocztowa – odbierz wybrany prezent po ID
app.post('/api/mail/claim', (req, res) => {
    const { id } = req.body || {};
    const auth = req.headers.authorization || '';
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    if (!token) return res.status(401).json({ error: 'Brak tokenu' });
    const players = readJson(PLAYERS_FILE);
    const p = players.find(x => x.token === token);
    if (!p) return res.status(404).json({ error: 'Nie znaleziono gracza' });
    const ban = checkBanStatus(p);
    if (ban.isBanned) {
        return res.status(403).json({ banned: true, banDays: ban.banDays, bannedUntil: ban.bannedUntil });
    }
    if (!Array.isArray(p.inbox)) p.inbox = [];
    const idx = p.inbox.findIndex(m => m.id === id);
    if (idx === -1) return res.status(404).json({ error: 'Prezent już odebrany' });
    const [claimed] = p.inbox.splice(idx, 1);
    writeJson(PLAYERS_FILE, players);
    res.json({ ok: true, claimed, remaining: p.inbox.length });
});

app.listen(PORT, () => {
    console.log(`Serwer działa! Panel admina: http://localhost:${PORT}/admin.html`);
});