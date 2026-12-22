// Smoke test for the Bunny Boo testbed. Run: npm test
// Drives the game through window.BB (test hook at the bottom of index.html).
const { test, expect } = require('@playwright/test');
const path = require('path');
const url = 'file://' + path.resolve(__dirname, '..', 'index.html');

async function skip(page) { await page.evaluate(() => BB.skipDialog()); }
async function waitRoom(page, name) {
  await page.waitForFunction(n => BB.state.room && BB.state.room.name === n, name, { timeout: 5000 });
  await page.waitForFunction(() => BB.dialogOpen(), null, { timeout: 3000 }).catch(() => {});
}
async function useAt(page, x, y) {
  await page.evaluate(([x, y]) => { BB.teleport(x, y); BB.press('KeyZ'); }, [x, y]);
  await page.waitForTimeout(80);
}
// the cups are gated behind talking to a girl first — run Vivi's greeting so a test can drink
async function meetVivi(page) {
  await page.evaluate(() => { BB.state.room.items.find(i => i.id === 'girlA').use(); });
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page);
  await page.waitForFunction(() => !BB.dialogOpen());
}

test('boots into tea party with 3 petals and a hidden log in playtest mode', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await waitRoom(page, 'title');           // boot lands on the title card
  await page.evaluate(() => BB.press('Space'));
  await waitRoom(page, 'teaparty');
  expect(await page.evaluate(() => BB.state.petals)).toBe(3);
  expect(await page.locator('#hudMode').textContent()).toBe('PLAYTEST');
  await page.evaluate(() => { BB.state.room.items[0].use(); });
  await page.waitForTimeout(100);
  const logText = await page.locator('#log').textContent();
  expect(logText).not.toMatch(/LIE|honest/);
  expect(errors).toEqual([]);
});

test('seed makes claims deterministic', async ({ page }) => {
  const roll = async seed => {
    await page.goto(url + `?seed=${seed}&skipIntro=1&lie1=0.5`);
    await waitRoom(page, 'floor1');
    return page.evaluate(() => { const c = BB.roomClaim(); return c.said + c.truth; });
  };
  const a = await roll(7), b = await roll(7);
  expect(a).toBe(b);
});

test('floor 1: correct pillow unlocks door, wrong pillow costs a petal', async ({ page }) => {
  await page.goto(url + '?seed=3&skipIntro=1&lie1=1&wrong1=petal');
  await waitRoom(page, 'floor1');
  await skip(page);
  const truth = await page.evaluate(() => BB.roomClaim().truth);
  const wrong = truth === 'left' ? 'right' : 'left';
  const pos = { left: [67, 84], right: [244, 84] };   // pillow hotspots live on the Figma beds now
  await useAt(page, ...pos[wrong]);
  await page.waitForFunction(() => BB.state.petals === 2);
  await skip(page);
  await page.waitForFunction(() => BB.dialogOpen(), null, { timeout: 2000 }).catch(() => {});
  await skip(page); // Boo's "Oops. Try the other one, then." (flow doc)
  await useAt(page, ...pos[truth]);
  await page.waitForFunction(() => BB.state.room.doors[0].locked === false);
  const s = await page.evaluate(() => BB.summary());
  expect(s.claims).toBe(1); // one claim, first decision counts
  expect(s.lies).toBe(1);
});

test('tell lab: runs N claims and produces a summary with a detection rate', async ({ page }) => {
  await page.goto(url + '?room=lab&seed=11&labClaims=5&mode=designer');
  await waitRoom(page, 'lab');
  await skip(page); // intro line
  for (let i = 0; i < 5; i++) {
    await page.waitForFunction(n => BB.session.claims.length === n && BB.dialogOpen(), i + 1);
    await skip(page);
    const truth = await page.evaluate(() => BB.roomClaim().truth);
    await useAt(page, truth === 'left' ? 68 : 252, 30);
  }
  await page.waitForFunction(() => BB.session.events.some(e => e.type === 'labDone'));
  const s = await page.evaluate(() => BB.summary());
  expect(s.claims).toBe(5);
  expect(s.correct).toBe(5);
  expect(s.liesCaught).toBe(s.lies);
  const exp = await page.evaluate(() => BB.exportSession());
  expect(exp.config.tellType).toBe('faceflip');
  expect(exp.claims.length).toBe(5);
});

test('combat off: doll room is a walk-through', async ({ page }) => {
  await page.goto(url + '?room=dollroom&seed=1&combat=0');
  await waitRoom(page, 'dollroom');
  expect(await page.evaluate(() => BB.state.dolls.length)).toBe(0);
  expect(await page.evaluate(() => BB.state.room.doors[0].locked)).toBe(false);
});

test('scenario "fight": wrong pick on floor 1 drops into a 2-doll punishment room', async ({ page }) => {
  await page.goto(url + '?seed=3&skipIntro=1&combat=1&wrong1=doll&lie1=1');
  await waitRoom(page, 'floor1');
  await skip(page);
  const truth = await page.evaluate(() => BB.roomClaim().truth);
  const wrong = truth === 'left' ? 'right' : 'left';
  await useAt(page, ...(wrong === 'left' ? [67, 84] : [244, 84]));
  await page.waitForFunction(() => BB.state.petals === 2);
  await skip(page);
  await waitRoom(page, 'dollroom');
  expect(await page.evaluate(() => BB.state.dolls.length)).toBe(2);
  expect(await page.evaluate(() => BB.state.room.doors[0].locked)).toBe(true);
});

test('scenario presets apply and the flow strip fills in', async ({ page }) => {
  await page.goto(url + '?seed=5&skipIntro=1&mode=designer');
  await waitRoom(page, 'floor1');
  await page.evaluate(() => BB.applyScenario('bluff'));
  expect(await page.evaluate(() => BB.cfg.falseTell)).toBe(0.3);
  const claimNode = await page.locator('#f1 .v').textContent();
  expect(claimNode).toMatch(/says (LEFT|RIGHT)/);
  expect(await page.locator('#rule').textContent()).toMatch(/FLOOR1/);
});

test('every torn note and the bunny are reachable inside the walkable area', async ({ page }) => {
  for (const room of ['floor1', 'floor2', 'floor3']) {
    await page.goto(url + `?seed=1&room=${room}&mode=designer`);
    await waitRoom(page, room);
    await skip(page);
    const ok = await page.evaluate(() => {
      const p = BB.state.player, items = BB.state.room.items.filter(i => i.id === 'note' || i.id === 'bunnyNpc');
      return items.every(it => {
        const cx = Math.max(42, Math.min(318 - 42 - p.w, it.x + it.w / 2 - p.w / 2)), cy = Math.max(22, Math.min(158 - p.h, it.y + it.h / 2 - p.h / 2));
        const d = Math.hypot(cx + p.w / 2 - (it.x + it.w / 2), cy + p.h / 2 - (it.y + it.h / 2));
        return d < BB.cfg.reach + Math.max(it.w, it.h) / 2;
      });
    });
    expect(ok, room).toBe(true);
  }
});

test('examining the bunny repeats the claim and re-fires the tell', async ({ page }) => {
  await page.goto(url + '?seed=3&skipIntro=1&lie1=1&mode=designer');
  await waitRoom(page, 'floor1');
  await skip(page);
  const before = await page.evaluate(() => BB.session.events.filter(e => e.type === 'tell').length);
  await useAt(page, 108, 32);
  await page.waitForTimeout(200);
  await page.evaluate(() => BB.press('KeyZ')); await page.waitForTimeout(100);   // finish line 1
  await page.evaluate(() => BB.press('KeyZ')); await page.waitForTimeout(400);   // advance to the claim line → tell
  await page.waitForFunction(n => BB.session.events.filter(e => e.type === 'tell').length > n, before, { timeout: 5000 });
  expect(await page.evaluate(() => BB.state.tellSeen)).toBe(true); // first-tell teach consumed
});

test('floor 2 gallery: rabbit/girl doors, wall scratch contradicts the bunny', async ({ page }) => {
  await page.goto(url + '?seed=4&room=floor2&mode=designer&note2=contradict');
  await waitRoom(page, 'floor2');
  await skip(page);
  const c = await page.evaluate(() => BB.roomClaim());
  expect(['rabbit', 'girl']).toContain(c.said);
  expect(['rabbit', 'girl']).toContain(c.truth);
  await useAt(page, 150, 72); // the wall scratch
  await page.waitForFunction(() => BB.session.events.some(e => e.type === 'worldClaim'));
  const ev = await page.evaluate(() => BB.session.events.find(e => e.type === 'worldClaim'));
  expect(ev.said).not.toBe(c.said); // contradict mode: scratch never agrees with Boo
});

test('floor 3: the mirror carries the tell, wrong pick throws you back into the room', async ({ page }) => {
  await page.goto(url + '?seed=2&room=floor3&mode=designer&lie3=1&tell3=0&wrong3=petal');
  await waitRoom(page, 'floor3');
  await skip(page);
  // no face tell, but the world tell fired: the reflection wears the wrong face
  expect(await page.evaluate(() => BB.state.room.mirrorTell)).toBe(true);
  expect(await page.evaluate(() => BB.session.events.some(e => e.type === 'tell' && e.tellType === 'mirror'))).toBe(true);
  const truth = await page.evaluate(() => BB.roomClaim().truth);
  const pos = { door: [62, 30], stairs: [244, 30] };
  await useAt(page, ...pos[truth === 'door' ? 'stairs' : 'door']);
  await page.waitForFunction(() => BB.state.petals === 2);
  await skip(page);
  expect(await page.evaluate(() => BB.state.room.name)).toBe('floor3');
});

test('three notes assemble the invitation: secret ending fires', async ({ page }) => {
  await page.goto(url + '?seed=6&room=floor3&mode=designer&lie3=0&tell3=0');
  await waitRoom(page, 'floor3');
  await skip(page);
  await page.evaluate(() => { ['floor1', 'floor2', 'floor3'].forEach(n => BB.state.notes.add(n)); });
  const truth = await page.evaluate(() => BB.roomClaim().truth); // honest roll: said === truth
  const pos = { door: [62, 30], stairs: [244, 30] };
  await useAt(page, ...pos[truth]);
  await page.waitForFunction(() => BB.session.events.some(e => e.type === 'ending' && e.secret === true), null, { timeout: 5000 });
});

test('doll room: Space throws mid-fight (with the plush), and the locked exit can be fled for free', async ({ page }) => {
  await page.goto(url + '?room=dollroom&seed=1&combat=1&dollSpeed=0&mode=designer');
  await waitRoom(page, 'dollroom');
  await skip(page);
  expect(await page.evaluate(() => BB.state.dolls.length)).toBe(3);
  // away from doors/items, Space is an attack, not an examine — she carries the plush here
  await page.evaluate(() => { BB.state.plush = true; BB.teleport(100, 120); BB.press('Space'); });
  await page.waitForFunction(() => BB.state.atk.cd > 0);
  expect(await page.evaluate(() => BB.dialogOpen())).toBe(false);
  // at the locked exit, Z flees: free by default, on to floor 3
  await page.evaluate(() => { BB.teleport(148, 30); BB.press('KeyZ'); });
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page);
  await waitRoom(page, 'floor3');
  expect(await page.evaluate(() => BB.state.petals)).toBe(3); // flee cost nothing
});

test('floor 2 after punishment: claim re-rolls and the doors work again', async ({ page }) => {
  await page.goto(url + '?room=floor2&seed=5&combat=1&wrong2=doll&lie2=1&dollSpeed=0&mode=designer');
  await waitRoom(page, 'floor2');
  await skip(page);
  const truth = await page.evaluate(() => BB.roomClaim().truth);
  const pos = { rabbit: [62, 30], girl: [246, 30] };
  await useAt(page, ...pos[truth === 'rabbit' ? 'girl' : 'rabbit']); // wrong on purpose
  await page.waitForFunction(() => BB.state.petals === 2);
  await skip(page);
  await waitRoom(page, 'dollroom');
  await skip(page);
  await page.evaluate(() => { BB.teleport(148, 30); BB.press('KeyZ'); }); // flee the punishment (free)
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page);
  await waitRoom(page, 'floor2');
  await skip(page);
  const c = await page.evaluate(() => BB.roomClaim());
  expect(c).not.toBeNull(); // the bug: claim was null after punishment, so doors were dead
  await useAt(page, ...pos[c.truth]);
  await waitRoom(page, 'dollroom'); // correct door progresses again
});

test('scenario B: a wrong pillow costs a petal but stays on the floor — no punishment room', async ({ page }) => {
  await page.goto(url + '?scenario=fight&seed=3&skipIntro=1&mode=designer');
  await waitRoom(page, 'floor1');
  await skip(page);
  const truth = await page.evaluate(() => BB.roomClaim().truth);
  const pos = { left: [67, 84], right: [244, 84] };   // pillow hotspots live on the Figma beds now
  await useAt(page, ...pos[truth === 'left' ? 'right' : 'left']); // wrong on purpose
  await page.waitForFunction(() => BB.state.petals === 2);
  await skip(page);
  expect(await page.evaluate(() => BB.state.room.name)).toBe('floor1'); // still here, no doll room
});

test('key pickup: soft fx spawns, HUD swaps the em-dash for the pixel key', async ({ page }) => {
  await page.goto(url + '?seed=3&skipIntro=1&lie1=1');
  await waitRoom(page, 'floor1');
  await skip(page);
  const truth = await page.evaluate(() => BB.roomClaim().truth);
  await useAt(page, ...(truth === 'left' ? [67, 84] : [244, 84]));
  await page.waitForFunction(() => BB.state.key === true);
  expect(await page.evaluate(() => BB.fxCount())).toBeGreaterThan(0);   // floating key
  expect(await page.evaluate(() => BB.state.glow > 0)).toBe(true);      // pale glow, not red scare
  expect(await page.evaluate(() => BB.state.scare > 0)).toBe(false);
  expect(await page.locator('#hudKey').isVisible()).toBe(true);         // key stamp appears only once held
});

test('floor 1 wears the Figma bedroom: beds + plush deco, standing Boo, hidden pillow hotspots', async ({ page }) => {
  await page.goto(url + '?seed=1&room=floor1&mode=designer');
  await waitRoom(page, 'floor1');
  const r = await page.evaluate(() => ({
    deco: BB.state.room.deco.map(d => d.k),
    bunny: (({ x, y, pose }) => ({ x, y, pose }))(BB.state.room.items.find(i => i.id === 'bunnyNpc')),
    pillowsHidden: BB.state.room.items.filter(i => i.pillow).map(i => !!i.hidden),
  }));
  expect(r.deco).toEqual(['bedBR', 'bedBR', 'plushLie']);
  expect(r.bunny).toEqual({ x: 100, y: 20, pose: 'stand' }); // Figma Horror room 1, re-seated in the purple wall box
  expect(r.pillowsHidden).toEqual([true, true]);
});

test('ignoring Boo can earn the disappointed face on its next line', async ({ page }) => {
  await page.goto(url + '?seed=3&skipIntro=1&lie1=1&mode=designer');
  await waitRoom(page, 'floor1');
  await skip(page);
  const truth = await page.evaluate(() => BB.roomClaim().truth); // lie1=1: Boo names the other pillow
  const pos = { left: [67, 84], right: [244, 84] };
  await useAt(page, ...pos[truth]); // doubt the claim, correctly → followed=false → Boo sulks
  await page.waitForFunction(() => BB.dialogOpen() && BB.dialogInfo().speaker === 'bunny'); // narrator key line is gone: the keyFx + HUD stamp are the cue
  expect(await page.evaluate(() => BB.dialogInfo().mood)).toBe('sad'); // seed 3: first sulk roll 0.288 < 0.6 — deterministic
});

test('end card: ending shows stats screen, Space returns to the title', async ({ page }) => {
  await page.goto(url + '?seed=6&room=floor3&mode=designer&lie3=0&tell3=0');
  await waitRoom(page, 'floor3');
  await skip(page);
  const truth = await page.evaluate(() => BB.roomClaim().truth);
  await useAt(page, ...(truth === 'door' ? [62, 30] : [244, 30]));
  await waitRoom(page, 'ending');
  await skip(page);
  await waitRoom(page, 'endcard');
  await page.evaluate(() => BB.press('Space'));
  await waitRoom(page, 'title');
});

test('release mode: testbed chrome is gone, audio buttons stay', async ({ page }) => {
  await page.goto(url + '?release=1&seed=1');
  await waitRoom(page, 'title');
  expect(await page.locator('.topbar').isVisible()).toBe(false);
  expect(await page.locator('#hudMode').isVisible()).toBe(false);
  expect(await page.locator('#bMusicT').isVisible()).toBe(true);
  expect(await page.locator('#bSfxT').isVisible()).toBe(true);
  // backtick must not reveal the admin rail in release
  await page.keyboard.press('Backquote');
  expect(await page.locator('#app').getAttribute('class')).toContain('norail');
  // game keys are swallowed even on key repeat, or the itch host page scrolls under WASD/arrows
  const prevented = await page.evaluate(() => {
    const mk = (code, repeat) => {
      const e = new KeyboardEvent('keydown', { code, repeat, cancelable: true, bubbles: true });
      document.body.dispatchEvent(e);
      return e.defaultPrevented;
    };
    return [mk('ArrowDown', true), mk('Space', true), mk('KeyW', true), mk('KeyS', false)];
  });
  expect(prevented).toEqual([true, true, true, true]);
  // release locks the page scroll (nothing for keyboard scroll to grab inside the iframe)
  expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).toBe('hidden');
  // frame UI: border art shows, help line is gone, health bar sits in the frame's bar slot
  expect(await page.locator('#frameUI').isVisible()).toBe(true);
  expect(await page.locator('.help').first().isVisible()).toBe(false);
  const stage = await page.locator('.stage').boundingBox();
  expect(Math.abs(stage.width / stage.height - 4 / 3)).toBeLessThan(0.01);
});

test('early boot classes: playtest/release chrome is right from the first paint', async ({ page }) => {
  // the inline script just inside #app must class the app before the rest of the page even parses
  await page.addInitScript(() => {
    window.__clsLog = [];
    new MutationObserver((muts) => {
      for (const m of muts) if (m.target.id === 'app') window.__clsLog.push(m.target.className);
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await page.goto(url + '?release=1&seed=1');
  await waitRoom(page, 'title');
  const first = await page.evaluate(() => window.__clsLog[0]);
  expect(first).toContain('pt');
  expect(first).toContain('rel');
  expect(first).toContain('norail');
});

test('audio: music follows the room (music box up top, drone in the house), M toggles sound', async ({ page }) => {
  await page.goto(url + '?seed=1');
  await waitRoom(page, 'title');
  expect(await page.evaluate(() => BB.audio.track())).toBe('musicbox');
  await page.evaluate(() => BB.goto('floor1'));
  await waitRoom(page, 'floor1');
  expect(await page.evaluate(() => BB.audio.track())).toBe('drone');
  await page.keyboard.press('m');
  await page.waitForFunction(() => !BB.audio.on());
  expect(await page.evaluate(() => BB.audio.track())).toBe(null);
  expect(await page.locator('#bMusicT.on').count()).toBe(0);
  expect(await page.locator('#bSfxT.on').count()).toBe(0);
});

test('audio: ♫ and SFX toggle independently, M mutes and restores both', async ({ page }) => {
  await page.goto(url + '?seed=1');
  await waitRoom(page, 'title');
  expect(await page.evaluate(() => BB.audio.track())).toBe('musicbox');
  // music off alone: track stops, sfx stays on
  await page.click('#bMusicT');
  await page.waitForFunction(() => BB.audio.track() === null);
  expect(await page.evaluate(() => BB.audio.sfxOn())).toBe(true);
  expect(await page.locator('#bMusicT.on').count()).toBe(0);
  expect(await page.locator('#bSfxT.on').count()).toBe(1);
  // sfx off alone
  await page.click('#bSfxT');
  expect(await page.evaluate(() => BB.audio.sfxOn())).toBe(false);
  // music back on while sfx stays off
  await page.click('#bMusicT');
  await page.waitForFunction(() => BB.audio.track() === 'musicbox');
  expect(await page.evaluate(() => BB.audio.sfxOn())).toBe(false);
  // M mutes everything; M again unmutes, keeping the per-channel picks
  await page.keyboard.press('m');
  await page.waitForFunction(() => !BB.audio.on());
  expect(await page.evaluate(() => BB.audio.track())).toBe(null);
  await page.keyboard.press('m');
  await page.waitForFunction(() => BB.audio.on());
  expect(await page.evaluate(() => BB.audio.musicOn())).toBe(true);
  // while master-muted, clicking ♫ revives only music
  await page.keyboard.press('m');
  await page.waitForFunction(() => !BB.audio.on());
  await page.click('#bMusicT');
  await page.waitForFunction(() => BB.audio.track() === 'musicbox');
  expect(await page.evaluate(() => BB.audio.sfxOn())).toBe(false);
});

test('layout editor: dragging a prop in designer mode persists across reload', async ({ page }) => {
  const u = url + '?seed=1&room=teaparty&mode=designer';
  await page.goto(u);
  await waitRoom(page, 'teaparty');
  await skip(page);
  const box = await page.locator('#game').boundingBox();
  const s = box.width / 320;
  const before = await page.evaluate(() => BB.state.room.deco.at(-1).x); // the plush
  await page.mouse.move(box.x + (before + 10) * s, box.y + 105 * s);
  await page.mouse.down();
  await page.mouse.move(box.x + (before - 40) * s, box.y + 105 * s, { steps: 4 });
  await page.mouse.up();
  const after = await page.evaluate(() => BB.state.room.deco.at(-1).x);
  expect(after).toBeLessThan(before);
  await page.goto(u); // reload: saved layout re-applies
  await waitRoom(page, 'teaparty');
  expect(await page.evaluate(() => BB.state.room.deco.at(-1).x)).toBe(after);
  await page.click('#cLayReset'); // reset restores the baked-in layout
  await waitRoom(page, 'teaparty');
  expect(await page.evaluate(() => BB.state.room.deco.at(-1).x)).toBe(before);
});

test('top bar: room tabs switch rooms, PLAY/EDIT toggles the rail', async ({ page }) => {
  await page.goto(url + '?seed=1&mode=designer');
  await waitRoom(page, 'title');
  await page.evaluate(() => BB.press('Space'));
  await waitRoom(page, 'teaparty');
  await page.click('.tab[data-room="floor2"]');
  await waitRoom(page, 'floor2');
  expect(await page.locator('.tab.cur').textContent()).toBe('FLOOR 2');
  await page.click('#mPlay');
  expect(await page.locator('#app').getAttribute('class')).toContain('norail');
  expect(await page.locator('#hudMode').textContent()).toBe('PLAYTEST');
  await page.click('#mEdit');
  expect(await page.locator('#app').getAttribute('class')).not.toContain('norail');
});

test('editor v2: selecting art shows the inspector, moving it carries its hotspot, undo restores both', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty&mode=designer');
  await waitRoom(page, 'teaparty');
  await skip(page);
  const ok = await page.evaluate(() => BB.editor.select('deco', 'vivi'));
  expect(ok).toBe(true);
  expect(await page.locator('#insWin').getAttribute('class')).not.toContain('hidden');
  expect(await page.locator('#insBody').textContent()).toContain('girlA'); // "carries hotspots: girlA"
  const before = await page.evaluate(() => {
    const g = BB.state.room.deco.find(d => d._id === 'vivi'), a = BB.state.room.items.find(i => i.id === 'girlA');
    return { gx: g.x, gy: g.y, ax: a.x, ay: a.y };
  });
  await page.evaluate(b => BB.editor.move(b.gx + 10, b.gy - 5), before);
  const after = await page.evaluate(() => {
    const g = BB.state.room.deco.find(d => d._id === 'vivi'), a = BB.state.room.items.find(i => i.id === 'girlA');
    return { gx: g.x, gy: g.y, ax: a.x, ay: a.y };
  });
  expect(after.gx).toBe(before.gx + 10);
  expect(after.ax).toBe(before.ax + 10);   // hotspot travelled with the art
  expect(after.ay).toBe(before.ay - 5);
  const lay = await page.evaluate(() => BB.editor.layout());
  expect(lay.teaparty.items.girlA.x).toBe(after.ax); // persisted
  await page.evaluate(() => BB.editor.undo());
  const undone = await page.evaluate(() => {
    const g = BB.state.room.deco.find(d => d._id === 'vivi'), a = BB.state.room.items.find(i => i.id === 'girlA');
    return { gx: g.x, ax: a.x };
  });
  expect(undone.gx).toBe(before.gx);
  expect(undone.ax).toBe(before.ax);
});

test('editor v2: per-item interact radius override changes what the player can reach', async ({ page }) => {
  await page.goto(url + '?seed=3&skipIntro=1&lie1=1');
  await waitRoom(page, 'floor1');
  await skip(page);
  // stand well outside the default radius (reach 14 + 19.5 = 33.5 from the pillow centre) — below it, clear of Boo by the door
  const far = await page.evaluate(() => {
    const it = BB.state.room.items.find(i => i.id === 'left');
    BB.teleport(it.x + it.w / 2 - 5, it.y + it.h / 2 + 40 - 7); BB.press('KeyZ');
    return BB.dialogOpen();
  });
  await page.waitForTimeout(80);
  expect(await page.evaluate(() => BB.dialogOpen())).toBe(false);
  await page.evaluate(() => { BB.state.room.items.find(i => i.id === 'left').reach = 40; BB.press('KeyZ'); });
  await page.waitForFunction(() => BB.dialogOpen()); // now in range: the pillow answers
});

test('music: per-room override beats the global pick and inherit falls back', async ({ page }) => {
  await page.goto(url + '?seed=1&skipIntro=1&sound=1');
  await waitRoom(page, 'floor1');
  await page.keyboard.press('a'); // gesture unlocks audio
  await page.waitForFunction(() => BB.audio.track() === 'drone');
  await page.evaluate(() => BB.music.set('floor1', 'musicbox'));
  await page.waitForFunction(() => BB.audio.track() === 'musicbox');
  await page.evaluate(() => BB.music.set('floor1', null));
  await page.waitForFunction(() => BB.audio.track() === 'drone');
  await page.evaluate(() => BB.music.set('floor1', 'off'));
  await page.waitForFunction(() => BB.audio.track() === null);
});

test('tea party is strictly 1:1 with the Figma frame — teaScale params/leftovers have no effect', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty&teaScale=0.5'); // stale/URL teaScale must be ignored
  await waitRoom(page, 'teaparty');
  const r = await page.evaluate(() => {
    const a = BB.state.room.items.find(i => i.id === 'girlA');
    const v = BB.state.room.deco.find(d => d._id === 'vivi');
    return { ax: a.x, ay: a.y, vx: v.x, vy: v.y, spawn: BB.state.room.spawn };
  });
  expect([r.vx, r.vy]).toEqual([111, 30]);   // Figma frame coordinates, verbatim
  expect([r.ax, r.ay]).toEqual([123, 68]);
  expect(r.spawn).toEqual({ x: 31, y: 121 });
});

test('title draws the baked start-screen card; end card stays config-driven', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url + '?seed=1&endTagline=SEE%20YOU%20SOON&titleFont=Atkinson%20Hyperlegible&mode=designer');
  await waitRoom(page, 'title');
  expect(await page.evaluate(() => !!(BB && document.querySelector('#game')))).toBe(true);
  expect(await page.evaluate(() => BB.cfg.endTagline)).toBe('SEE YOU SOON');
  expect(await page.locator('[data-cfg="endTagline"]').inputValue()).toBe('SEE YOU SOON');
  await page.waitForTimeout(300); // let a few title frames draw the baked card + blink
  expect(errors).toEqual([]);
});

test('horror floors: the purple-remapped charRef stands in for the rect player (and can be turned off)', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url + '?seed=1&skipIntro=1&sprChar=1');
  await waitRoom(page, 'floor1');
  await skip(page);
  await page.waitForTimeout(200); // frames draw the remapped sprite
  await page.goto(url + '?seed=1&skipIntro=1&sprChar=0');
  await waitRoom(page, 'floor1');
  await page.waitForTimeout(200);
  expect(errors).toEqual([]);
});

test('title is baked art (no card elements); the end card keeps its editable tagline', async ({ page }) => {
  await page.goto(url + '?seed=1&room=title&mode=designer');
  await waitRoom(page, 'title');
  // the title has nothing to select any more — its text/art live in titleCard.png
  expect(await page.evaluate(() => BB.editor.select('card', 'titleText'))).toBe(false);
  expect(await page.evaluate(() => BB.editor.select('card', 'bunny'))).toBe(false);
});

test('PROD mode: production preview shows the release view with a way back', async ({ page }) => {
  await page.goto(url + '?seed=1&room=floor1&skipIntro=1&mode=designer');
  await waitRoom(page, 'floor1');
  await page.click('#mProd');
  expect(await page.locator('#app').getAttribute('class')).toContain('rel');   // no testbed chrome
  expect(await page.locator('#app').getAttribute('class')).toContain('norail');
  expect(await page.locator('#prodExit').getAttribute('class')).not.toContain('hidden');
  await page.locator('#game').click();          // focus the canvas
  await page.keyboard.press('t');               // T exits back to EDIT
  await page.waitForFunction(() => BB.cfg.mode === 'designer');
  expect(await page.locator('#app').getAttribute('class')).not.toContain('rel');
  expect(await page.locator('#prodExit').getAttribute('class')).toContain('hidden');
  // T from EDIT enters the player view too
  await page.keyboard.press('t');
  await page.waitForFunction(() => BB.prod.on());
  expect(await page.locator('#app').getAttribute('class')).toContain('rel');
  await page.click('#prodExit');                // the corner chip also exits
  await page.waitForFunction(() => !BB.prod.on());
  expect(await page.evaluate(() => BB.cfg.mode)).toBe('designer');
});

test('movement: diagonals work — W is not eaten while a horizontal key is held', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  await skip(page);
  const before = await page.evaluate(() => ({ x: BB.state.player.x, y: BB.state.player.y }));
  await page.evaluate(() => { BB.hold('KeyD', true); BB.hold('KeyW', true); });
  await page.waitForTimeout(400);
  await page.evaluate(() => { BB.hold('KeyD', false); BB.hold('KeyW', false); });
  const after = await page.evaluate(() => ({ x: BB.state.player.x, y: BB.state.player.y }));
  expect(after.x).toBeGreaterThan(before.x);
  expect(after.y).toBeLessThan(before.y); // moved up while moving right
});

test('doll room: dolls sit asleep until Boo finishes her line, then stand up (flow doc)', async ({ page }) => {
  await page.goto(url + '?seed=1&room=dollroom&combat=1');
  await waitRoom(page, 'dollroom');
  expect(await page.evaluate(() => BB.state.dolls.length)).toBe(3);
  expect(await page.evaluate(() => BB.state.dolls.every(d => d.sit))).toBe(true); // asleep during the line
  const pos = await page.evaluate(() => BB.state.dolls.map(d => d.x + ',' + d.y).join(' '));
  await skip(page);
  await page.waitForFunction(() => BB.state.dolls.every(d => !d.sit), null, { timeout: 3000 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => BB.state.dolls.map(d => d.x + ',' + d.y).join(' '))).not.toBe(pos); // awake and walking
});

test('tea party: the tell fires on the word "Promise", not at the start of the line', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  await skip(page);
  await page.evaluate(() => { BB.state.room.items.find(i => i.id === 'girlA').use(); });
  await page.waitForFunction(() => BB.dialogOpen());
  await page.evaluate(() => BB.press('KeyZ')); // complete line 1 instantly
  await page.waitForTimeout(120);
  await page.evaluate(() => BB.press('KeyZ')); // advance to the claim line — typing starts
  await page.waitForTimeout(350); // ~14 chars typed at 40 cps, well before "Promise" (~char 55)
  expect(await page.evaluate(() => BB.session.events.some(e => e.type === 'tell'))).toBe(false);
  await page.waitForFunction(() => BB.session.events.some(e => e.type === 'tell'), null, { timeout: 4000 });
});

test('interact picks the nearest hot item — standing at the cup drinks the cup, not Vivi', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  await skip(page);
  await meetVivi(page);
  await useAt(page, 112, 94); // inside both the cup's and Vivi's reach
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page);
  await waitRoom(page, 'floor1'); // drinking the cup sends you to the basement — Vivi's greeting would not
});

test('tea party: the sprite HEAD reaches the cups — standing in FRONT of the table drinks, no need to walk onto it', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  await skip(page);
  await meetVivi(page);
  await useAt(page, 112, 128); // the closest she can get from the front; only the head is near CUP L
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page);
  await waitRoom(page, 'floor1'); // the drink fired
});

test('tea party: cups refuse until you have talked to one of the girls', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  await skip(page);
  await useAt(page, 112, 94); // try CUP L cold — no hello yet
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page);
  await page.waitForFunction(() => !BB.dialogOpen());
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => BB.state.room.name)).toBe('teaparty'); // refused, still at the party
  expect(await page.evaluate(() => BB.session.events.some(e => e.type === 'decision'))).toBe(false);
  // Mara counts too — either girl unlocks the cups
  await page.evaluate(() => { BB.state.room.items.find(i => i.id === 'girlB').use(); });
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page);
  await page.waitForFunction(() => !BB.dialogOpen());
  await useAt(page, 112, 94);
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page);
  await waitRoom(page, 'floor1');
});

test('tea party: drinking fades through a black text interlude before floor 1', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  await skip(page);
  await meetVivi(page);
  await useAt(page, 112, 94);
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page);
  await page.waitForFunction(() => BB.interlude(), null, { timeout: 3000 }); // black screen holds while the line breathes
  expect((await page.evaluate(() => BB.interlude())).text).toContain('eyes close');
  expect(await page.evaluate(() => BB.state.room.name)).toBe('teaparty'); // still black at the party — the room switches after
  await waitRoom(page, 'floor1');
});

test('every dialog renders in-canvas with the Figma box — the DOM textbox is gone', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  await page.waitForFunction(() => BB.dialogOpen());
  expect(await page.locator('#dlg').count()).toBe(0); // no DOM dialog container anywhere
  await skip(page);
  await page.goto(url + '?seed=1&skipIntro=1');
  await waitRoom(page, 'floor1');
  await page.waitForFunction(() => BB.dialogOpen()); // floors speak through the same in-canvas box
  expect(await page.locator('#dlg').count()).toBe(0);
});

test('HUD health bar: Figma bunny bar shows instead of hearts and drops a bunny with a petal', async ({ page }) => {
  await page.goto(url + '?seed=3&skipIntro=1&lie1=1&wrong1=petal');
  await waitRoom(page, 'floor1');
  await skip(page);
  const bar = page.locator('#hudHealth');
  await page.waitForFunction(() => !document.getElementById('hudHealth').hidden);
  expect(await page.locator('#hudPetals').isHidden()).toBe(true); // hearts replaced
  const full = await bar.getAttribute('src');
  const truth = await page.evaluate(() => BB.roomClaim().truth);
  await useAt(page, ...(truth === 'left' ? [271, 84] : [48, 84])); // wrong pillow
  await page.waitForFunction(() => BB.state.petals === 2);
  expect(await bar.getAttribute('src')).not.toBe(full); // 2/3 state swapped in
  expect(await bar.isHidden()).toBe(false);
});

test('floor 3 dressing: mirror-set deco, wordless mirror reveal, no key stamp until held', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url + '?seed=2&room=floor3&mode=designer');
  await waitRoom(page, 'floor3');
  await skip(page);
  expect(await page.locator('#hudKey').isHidden()).toBe(true);   // no empty KEY slot, no room name — icons only
  const deco = await page.evaluate(() => BB.state.room.deco.map(d => d.k));
  expect(deco).toContain('stairsArt');
  expect(deco.join()).not.toContain('painting'); // the gallery moved down to floor 2
  await useAt(page, 70, 90);   // stand right up against the glass
  await page.waitForFunction(() => BB.dialogOpen());
  expect((await page.evaluate(() => BB.dialogInfo())).speaker).toBe('mirror');   // the reveal is visual: ears portrait, no caption
  await skip(page);
  expect(errors).toEqual([]);
});

test('floor 2 hangs the painting set moved down from floor 3', async ({ page }) => {
  await page.goto(url + '?seed=1&room=floor2&mode=designer');
  await waitRoom(page, 'floor2');
  const deco = await page.evaluate(() => BB.state.room.deco.map(d => d.k));
  expect(deco).toEqual(['painting1', 'painting1', 'painting3']); // painting2 is the interactive PAINTING item
  expect(await page.evaluate(() => !!BB.state.room.items.find(i => i.id === 'note' && i.paint))).toBe(true);
});

test('floor 1: TAKE IT collects the little bunny and she carries it for the rest of the run', async ({ page }) => {
  await page.goto(url + '?seed=1&room=floor1&mode=designer');
  await waitRoom(page, 'floor1');
  await skip(page);
  expect(await page.evaluate(() => BB.state.room.deco.map(d => d.k))).toContain('plushLie');
  await useAt(page, 235, 100); // the foot of ROSE's bed, where the plush lies
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page); // fast-forwards to the question and STOPS on the choice
  expect((await page.evaluate(() => BB.dialogInfo())).choices).toEqual(['TAKE IT', 'LEAVE IT']);
  await page.evaluate(() => BB.press('KeyZ')); // confirm TAKE IT (default selection)
  await page.waitForFunction(() => BB.state.plush === true);
  expect(await page.evaluate(() => BB.state.room.deco.map(d => d.k))).not.toContain('plushLie'); // taken off the bed
  await skip(page);
  await page.evaluate(() => BB.goto('floor2'));
  await waitRoom(page, 'floor2');
  expect(await page.evaluate(() => BB.state.plush)).toBe(true); // idle now draws the heroBunny held pose
  await page.evaluate(() => BB.goto('floor1'));
  await waitRoom(page, 'floor1');
  expect(await page.evaluate(() => BB.state.room.deco.map(d => d.k))).not.toContain('plushLie'); // never respawns
});

test('floor 1: LEAVE IT keeps the bunny on the bed and the offer comes back', async ({ page }) => {
  await page.goto(url + '?seed=1&room=floor1&mode=designer');
  await waitRoom(page, 'floor1');
  await skip(page);
  await useAt(page, 235, 100);
  await page.waitForFunction(() => BB.dialogOpen());
  await skip(page);
  await page.keyboard.press('ArrowRight'); // move the pick to LEAVE IT
  await page.waitForFunction(() => BB.dialogInfo() && BB.dialogInfo().sel === 1);
  await page.evaluate(() => BB.press('KeyZ'));
  await page.waitForFunction(() => !BB.dialogOpen());
  expect(await page.evaluate(() => BB.state.plush)).toBe(false);
  expect(await page.evaluate(() => BB.state.room.deco.map(d => d.k))).toContain('plushLie'); // still on the bed
  await useAt(page, 235, 100); // she can change her mind
  await page.waitForFunction(() => BB.dialogOpen());
});

test('mirror reveal auto-closes: the box blinks in and dismisses itself', async ({ page }) => {
  await page.goto(url + '?seed=2&room=floor3&mode=designer');
  await waitRoom(page, 'floor3');
  await skip(page);
  await useAt(page, 70, 90);
  await page.waitForFunction(() => BB.dialogOpen());
  expect((await page.evaluate(() => BB.dialogInfo())).speaker).toBe('mirror');
  await page.waitForFunction(() => !BB.dialogOpen(), null, { timeout: 3000 }); // no key press: it closes on its own
});

test('no plush = no attack; with it, a button eye flies and pops a doll', async ({ page }) => {
  await page.goto(url + '?seed=1&room=dollroom&combat=1&dollSpeed=0&mode=designer');
  await waitRoom(page, 'dollroom');
  await skip(page);
  await page.evaluate(() => { BB.teleport(155, 100); BB.press('KeyX'); }); // empty hands
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => BB.state.shots.length + BB.state.atk.cd)).toBe(0); // nothing fired, no cooldown
  expect(await page.evaluate(() => BB.state.dolls.length)).toBe(3);
  await page.evaluate(() => { BB.state.plush = true; BB.hold('KeyW', true); });
  await page.waitForTimeout(120); // face up toward the middle doll at (160,40)
  await page.evaluate(() => { BB.hold('KeyW', false); BB.press('KeyX'); });
  await page.waitForFunction(() => BB.state.shots.length === 1);
  await page.waitForFunction(() => BB.state.dolls.length === 2, null, { timeout: 3000 }); // the shot lands
});

test('horror player: walking all four directions renders without errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url + '?seed=1&room=floor1&mode=designer');
  await waitRoom(page, 'floor1');
  await skip(page);
  for (const k of ['KeyD', 'KeyA', 'KeyW', 'KeyS']) {
    await page.evaluate(c => BB.hold(c, true), k);
    await page.waitForTimeout(180);
    await page.evaluate(c => BB.hold(c, false), k);
  }
  await page.waitForTimeout(150);   // idle facing down = heroIdle pose
  expect(errors).toEqual([]);
});

test('music: a global pick never leaks into the house — horror rooms stay on the drone', async ({ page }) => {
  await page.goto(url + '?seed=1&skipIntro=1&sound=1&music=musicbox');   // a stale saved global pick (e.g. a music-box audition)
  await waitRoom(page, 'floor1');
  await page.keyboard.press('a');   // gesture unlocks audio
  await page.waitForFunction(() => BB.audio.track() === 'drone');       // the house keeps its horror loop
  await page.evaluate(() => BB.goto('teaparty'));
  await page.waitForFunction(() => BB.state.room && BB.state.room.name === 'teaparty');
  await page.waitForFunction(() => BB.audio.track() === 'musicbox');    // the pick still colors the facade
});

test('dialog faces: the bunny shows only on its own lines, narration wears the girl', async ({ page }) => {
  // press through the open dialog like a player and note whose face each line wears
  const faces = () => page.evaluate(async () => {
    const out = [], frame = () => new Promise(r => requestAnimationFrame(r));
    while (!BB.dialogOpen()) await frame();
    while (BB.dialogOpen()) {
      const { speaker, line } = BB.dialogInfo();
      if (!out.length || out[out.length - 1][1] !== line) out.push([speaker, line]);
      BB.press('KeyZ'); await frame(); await frame();
    }
    return out.map(([s]) => s);
  });
  const examine = id => page.evaluate(id => { BB.state.room.items.find(i => i.id === id).use(); }, id);
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  expect(await faces()).toEqual([null, null]);
  await examine('girlA'); expect(await faces()).toEqual([null, 'vivi']);
  await examine('girlB'); expect(await faces()).toEqual([null, 'mara']);
  await examine('bunny'); expect(await faces()).toEqual([null, null]);
  const expected = {
    floor1: [null, 'bunny', 'bunny'],
    floor2: [null, null, 'bunny'],
    floor3: [null, 'bunny'],
    ending: [null, null, 'bunny'],
  };
  for (const [room, who] of Object.entries(expected)) {
    await page.evaluate(r => BB.goto(r), room);
    await waitRoom(page, room);
    expect(await faces(), room).toEqual(who);
  }
  await waitRoom(page, 'endcard');   // the ending moves on by itself; let that finish before jumping
  await page.evaluate(() => BB.goto('dollroom'));
  await waitRoom(page, 'dollroom');
  expect(await faces()).toEqual(['bunny']);
  await examine('bunnyNpc'); expect(await faces()).toEqual([null]);   // looking at it is not it talking
  // a wrong pick: the narrator tells what you found, then the bunny answers with its own face
  await page.evaluate(() => BB.goto('floor1'));
  await waitRoom(page, 'floor1');
  await faces();
  await page.evaluate(() => { const c = BB.roomClaim(); BB.state.room.items.find(i => i.pillow && i.id !== c.truth).use(); });
  expect(await faces()).toEqual([null, 'bunny']);
});

test('dialog names: speakers get a name line, narration and the wall scratch do not', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const info = () => page.evaluate(() => { const { speaker, name } = BB.dialogInfo(); return [speaker, name]; });
  // is anything really written on the name line? (the strip above the words, right of the portrait)
  const written = () => page.evaluate(async () => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const d = document.getElementById('game').getContext('2d').getImageData(78 * 3, 133 * 3, 90, 15).data;
    return new Set(Array.from({ length: d.length / 4 }, (_, i) => d.slice(i * 4, i * 4 + 3).join())).size > 1;
  });
  const next = () => page.evaluate(async () => {
    const from = BB.dialogInfo().line;
    while (BB.dialogInfo().line === from) { BB.press('KeyZ'); await new Promise(r => requestAnimationFrame(r)); }
  });
  const examine = id => page.evaluate(id => { BB.state.room.items.find(i => i.id === id).use(); }, id);
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  expect(await info()).toEqual([null, null]);
  expect(await written()).toBe(false);
  await skip(page);
  for (const [id, who] of [['girlA', 'vivi'], ['girlB', 'mara']]) {
    await examine(id);
    expect(await info()).toEqual([null, null]);
    await next();
    expect(await info()).toEqual([who, who.toUpperCase()]);
    expect(await written()).toBe(true);
    await skip(page);
  }
  await page.evaluate(() => BB.goto('floor2'));
  await waitRoom(page, 'floor2');
  expect(await written()).toBe(false);
  await next(); await next();
  expect(await info()).toEqual(['bunny', 'BUNNY']);
  expect(await written()).toBe(true);
  await skip(page);
  await examine('wallnote');
  expect(await info()).toEqual(['note', null]);
  expect(errors).toEqual([]);
});

test('dialog text is 24px and every line fits the box, longest claims included', async ({ page }) => {
  // record what the dialog really draws: font, text and position (canvas pixels, 3 per art pixel)
  await page.addInitScript(() => {
    window.drawn = [];
    const real = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (t, x, y) {
      if (this.getTransform().a === 1 && this.canvas.id === 'game') window.drawn.push({ t, font: this.font, x, y, right: x + this.measureText(t).width });
      return real.apply(this, arguments);
    };
  });
  const check = async (room, prepare) => {
    if (prepare) await page.evaluate(prepare);
    await page.waitForFunction(() => BB.dialogOpen());
    const lines = await page.evaluate(async () => {
      const out = [], frame = () => new Promise(r => requestAnimationFrame(r));
      while (BB.dialogOpen()) {
        const { line, name } = BB.dialogInfo();
        BB.press('KeyZ'); await frame(); await frame();          // finish typing
        window.drawn = []; await frame(); await frame();
        const seen = [...new Map(window.drawn.map(d => [d.t + d.y, d])).values()];
        out.push({ line, name, seen });
        BB.press('KeyZ'); await frame(); await frame();
        if (BB.dialogInfo()?.choices) break;
      }
      return out;
    });
    for (const { line, name, seen } of lines) {
      const words = seen.filter(d => d.t !== name || d.y > 137 * 3);
      expect(words.map(d => d.t).join(' '), room).toBe(line);    // nothing cut off
      for (const d of seen) {
        expect(d.font).toContain('24px');
        expect(d.right, line).toBeLessThanOrEqual((16 + 282) * 3);
        expect(d.y - 15, line).toBeGreaterThanOrEqual((125 + 4) * 3);   // capitals are 15px tall
        expect(d.y, line).toBeLessThanOrEqual((125 + 43) * 3);
      }
      if (name) expect(Math.min(...words.map(d => d.y)) - 15, line).toBeGreaterThan(136 * 3);   // clear of the name line
    }
    return lines.length;
  };
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  await page.evaluate(() => document.fonts.ready);
  let n = await check('tea party');
  n += await check('vivi', () => { BB.state.room.items.find(i => i.id === 'girlA').use(); });
  for (const seed of [1, 2, 3]) for (const room of ['floor1', 'floor2', 'dollroom', 'floor3']) {
    await page.evaluate(([room, seed]) => { BB.cfg.seed = seed; BB.goto(room); }, [room, seed]);
    await waitRoom(page, room);
    n += await check(room);
  }
  // the longest line of all: the wrong pick on the stairs
  const long = await page.evaluate(() => BB.wrapDialog('It was never a stairway. The steps climb into the dark and set you back down here.').length);
  expect(long).toBe(3);
  expect(n).toBeGreaterThan(25);
});

const walk = async (page, key, ms) => {
  await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key);
};
const me = page => page.evaluate(() => ({ x: BB.state.player.x, y: BB.state.player.y }));

test('tea party: the table is solid from every side, and she can walk around it to both cups and both girls', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty&speed=240');
  await waitRoom(page, 'teaparty');
  await skip(page);
  const put = (x, y) => page.evaluate(([x, y]) => BB.teleport(x, y), [x, y]);
  await put(155, 160); await walk(page, 'ArrowUp', 400);
  expect((await me(page)).y + 14).toBeGreaterThanOrEqual(141);      // from the front: feet stay below the table legs
  await put(155, 84); await walk(page, 'ArrowDown', 400);
  expect((await me(page)).y + 14).toBeLessThanOrEqual(108);         // from behind
  await put(31, 112); await walk(page, 'ArrowRight', 500);
  expect((await me(page)).x + 10).toBeLessThanOrEqual(80);          // from the left
  await put(290, 112); await walk(page, 'ArrowLeft', 500);
  expect((await me(page)).x).toBeGreaterThanOrEqual(239);           // from the right
  // with the real keys only: from the front, round the left chair, to the back of the table
  await put(155, 150);
  await walk(page, 'ArrowLeft', 700); await walk(page, 'ArrowUp', 500); await walk(page, 'ArrowRight', 500);
  const back = await me(page);
  expect(back.x).toBeGreaterThan(80); expect(back.y + 14).toBeLessThanOrEqual(108);
  // every spot she needs is on free floor and answers
  const reach = await page.evaluate(() => {
    const out = {}, s = { x: 80, y: 108, w: 159, h: 33 };
    for (const it of BB.state.room.items) out[it.id] = false;
    window.calls = null;
    const real = {}; for (const it of BB.state.room.items) { real[it.id] = it.use; it.use = () => { window.calls = it.id; }; }
    return new Promise(async done => {
      const frame = () => new Promise(r => requestAnimationFrame(r));
      for (let x = 20; x < 300; x += 12) for (const y of [90, 128, 150]) {
        const feet = y + 14; if (x + 10 > s.x && x < s.x + s.w && feet > s.y && feet < s.y + s.h) continue;
        BB.teleport(x, y); window.calls = null; BB.press('KeyZ'); await frame(); await frame();
        if (window.calls) out[window.calls] = true;
      }
      done(out);
    });
  });
  expect(reach).toEqual({ girlA: true, girlB: true, left: true, right: true, bunny: true });
});

test('tea party: behind the table she is drawn behind it, in front she is drawn over it', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  await skip(page);
  await page.waitForFunction(() => BB.state.fade === 0);   // the room has finished fading in
  const clothChanged = async (x, y) => page.evaluate(async ([x, y]) => {
    const cv = document.getElementById('game'), k = cv.width / 320, frame = () => new Promise(r => requestAnimationFrame(r));
    // a strip of tablecloth right of the plate and the teapot, clear of any glow box
    const grab = () => cv.getContext('2d').getImageData(158 * k, 104 * k, 10 * k, 14 * k).data.join();
    BB.teleport(20, 150); await frame(); await frame(); const empty = grab();
    BB.teleport(x, y); await frame(); await frame(); return grab() !== empty;
  }, [x, y]);
  expect(await clothChanged(152, 92)).toBe(false);   // feet behind the table: the cloth hides her
  expect(await clothChanged(152, 128)).toBe(true);   // feet in front of it: she hides the cloth
});

test('labels: the name of the thing in reach is drawn after the girl, inside the picture', async ({ page }) => {
  await page.addInitScript(() => {
    window.order = [];
    const P = CanvasRenderingContext2D.prototype, img = P.drawImage, txt = P.fillText;
    P.drawImage = function (im) { window.order.push('img'); return img.apply(this, arguments); };
    P.fillText = function (t, x, y) { window.order.push({ t, x, y, w: this.measureText(t).width }); return txt.apply(this, arguments); };
  });
  await page.goto(url + '?seed=1&skipIntro=1');
  await waitRoom(page, 'floor1');
  await skip(page);
  const check = async (x, y, text) => {
    const o = await page.evaluate(async ([x, y]) => {
      const frame = () => new Promise(r => requestAnimationFrame(r));
      BB.teleport(x, y); await frame(); window.order = []; await frame(); return window.order;
    }, [x, y]);
    const i = o.findIndex(e => e.t === text);
    expect(i, text).toBeGreaterThan(-1);
    expect(o.slice(i).includes('img'), text + ' has nothing drawn over it').toBe(false);
    expect(o[i].x).toBeGreaterThanOrEqual(0); expect(o[i].x + o[i].w).toBeLessThanOrEqual(320); expect(o[i].y).toBeGreaterThanOrEqual(8);
  };
  const clear = async () => {   // and it never covers the girl herself
    const { o, g } = await page.evaluate(() => ({ o: window.order.filter(e => e.t).pop(), g: BB.girlBox() }));
    const hit = o.x < g.x + g.w && o.x + o.w > g.x && o.y - 6 < g.y + g.h && o.y > g.y;
    expect(hit, o.t + ' covers the girl').toBe(false);
  };
  const go = async room => { await page.evaluate(r => BB.goto(r), room); await waitRoom(page, room); await skip(page); };
  await check(155, 26, 'EXIT (locked)'); await clear();
  await check(155, 33, 'EXIT (locked)'); await clear();
  await check(67, 84, 'PILLOW L'); await clear();
  await check(235, 100, 'PLUSH'); await clear();
  await go('floor2');
  await check(62, 30, 'RABBIT DOOR'); await clear();
  await check(150, 72, 'WALL SCRATCH'); await clear();
  await go('floor3');
  await check(244, 30, 'STAIRS'); await clear();
  await check(70, 90, 'MIRROR'); await clear();
  await go('teaparty');
  await check(112, 128, 'CUP L'); await clear();
  await check(150, 128, 'VIVI'); await clear();
});

test('focus: she stops walking when the window loses focus or Cmd swallows the keyup', async ({ page }) => {
  await page.goto(url + '?seed=1&room=teaparty');
  await waitRoom(page, 'teaparty');
  await skip(page);
  const stops = async (start, leave) => {
    await page.evaluate(() => BB.teleport(20, 150));
    await page.evaluate(start);
    await page.waitForTimeout(150);
    expect((await me(page)).x).toBeGreaterThan(20);        // she really was walking
    await page.evaluate(leave); await page.waitForTimeout(50);
    const a = await me(page); await page.waitForTimeout(200);
    expect(await me(page)).toEqual(a);
  };
  const right = () => { dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', key: 'ArrowRight' })); };
  await stops(right, () => { dispatchEvent(new Event('blur')); });
  await stops(right, () => { dispatchEvent(new KeyboardEvent('keyup', { code: 'MetaLeft', key: 'Meta' })); });
  await stops(right, () => { dispatchEvent(new Event('contextmenu')); });
  await page.evaluate(() => BB.teleport(20, 150)); await page.evaluate(right); await page.waitForTimeout(150);
  expect((await me(page)).x).toBeGreaterThan(20);          // and the keys work again afterwards
});

test('seed: the shipped game rolls a new run each time, a ?seed= link and the testbed stay repeatable', async ({ page }) => {
  const runs = async (query, n) => {
    await page.goto(url + query); await waitRoom(page, 'title');
    return page.evaluate(n => { const out = []; for (let i = 0; i < n; i++) { BB.state.busy = false; BB.resetRun(); out.push(BB.seed()); } return out; }, n);
  };
  const shipped = await runs('?release=1', 6);
  expect(new Set(shipped).size).toBe(6);
  expect(new Set(await runs('', 3))).toEqual(new Set([1]));
  expect(new Set(await runs('?release=1&seed=7', 3))).toEqual(new Set([7]));
});
