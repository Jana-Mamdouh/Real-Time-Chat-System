"""Drives the real Next.js UI with several browser contexts and saves the documentation screenshots.
Usage: python3 scripts/ui_demo.py phase1|phase2   (servers must already be running)"""
import sys, time
from playwright.sync_api import sync_playwright

OUT = 'docs/screenshots/'
BASE = 'http://localhost:3000'
ADMIN_KEY = 'change-me-admin-key'
VIEW = {'width': 1280, 'height': 760}

def join(page, name, room, key=''):
    page.goto(BASE + '/chat')
    page.wait_for_selector('text=Server connected')
    page.fill('#name', name)
    page.select_option('#room', room)
    if key: page.fill('#key', key)
    page.click('text=Join room')
    page.wait_for_selector('.composer')

def say(page, text):
    page.fill('.composer input', text)
    page.click('.composer button.primary')

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = lambda: b.new_context(viewport=VIEW)
    if sys.argv[1] == 'phase1':
        home = ctx().new_page(); home.goto(BASE + '/'); home.screenshot(path=OUT + '01-home.png')
        j = ctx().new_page(); j.goto(BASE + '/chat'); j.wait_for_selector('text=Server connected'); j.fill('#name', 'Alice'); j.screenshot(path=OUT + '02-join-screen.png')

        dash = ctx().new_page(); dash.goto(BASE + '/admin'); dash.wait_for_selector('text=Live (SSE)')
        alice, bob, carol = ctx().new_page(), ctx().new_page(), ctx().new_page()
        join(alice, 'Alice', 'general', ADMIN_KEY); join(bob, 'Bob', 'general'); join(carol, 'Carol', 'games')

        say(alice, 'Hi Bob, welcome to #general!'); time.sleep(0.8)
        say(bob, 'Thanks Alice! Is the CS425 assignment due Sunday?'); time.sleep(0.8)
        say(carol, 'Anyone up for a game in #games?'); time.sleep(0.8)
        alice.screenshot(path=OUT + '03-rooms-general-alice.png')
        carol.screenshot(path=OUT + '04-rooms-games-carol-isolated.png')

        bob.click('.composer input'); bob.keyboard.type('Working on the live chat part now', delay=40)
        alice.wait_for_selector('.typing:has-text("Bob is typing")'); alice.screenshot(path=OUT + '05-typing-indicator.png')
        bob.keyboard.press('Enter'); time.sleep(0.8)
        alice.wait_for_function('document.querySelector(".typing").innerText.trim()===""')

        time.sleep(1.2); bob.click('text=Send 5 rapid messages'); time.sleep(0.4)
        bob.screenshot(path=OUT + '06-rate-limit.png')
        time.sleep(1.5)

        bob.click('text=Go offline'); bob.wait_for_selector('.banner.off'); time.sleep(0.5)
        for t in ['While you were away: message 1', 'While you were away: message 2', 'While you were away: message 3']:
            say(alice, t); time.sleep(0.7)
        bob.screenshot(path=OUT + '07-offline-state.png')
        bob.click('text=Reconnect'); bob.wait_for_selector('text=recovered 3 missed messages'); time.sleep(0.5)
        bob.screenshot(path=OUT + '08-state-recovery.png')
        dash.screenshot(path=OUT + '09-dashboard.png')

        alice.screenshot(path=OUT + '10-admin-controls.png')
        alice.click('.person:has-text("Bob") >> text=Mute'); time.sleep(0.6)
        bob.screenshot(path=OUT + '11-muted-user.png'); alice.screenshot(path=OUT + '12-muted-seen-by-admin.png')
        alice.click('.person:has-text("Bob") >> text=Unmute'); time.sleep(0.6)
        alice.click('.person:has-text("Bob") >> text=Kick'); time.sleep(0.8)
        bob.screenshot(path=OUT + '13-kicked-user.png')
        carol.context.close(); time.sleep(0.8)
        alice.screenshot(path=OUT + '14-presence-online-offline.png')
        dash.screenshot(path=OUT + '15-dashboard-after.png')
    else:
        d = ctx().new_page(); join(d, 'Dana', 'general'); time.sleep(1)
        d.screenshot(path=OUT + '16-persistence-after-restart.png')
    b.close()
print('screenshots done')
