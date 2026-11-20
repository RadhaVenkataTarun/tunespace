"""Wrong passwords from one visitor must not lock out the owner; guessing from many machines is still slowed down."""
import time

from app.routers import auth as auth_router
from tests.helpers import make_client


def login(c, password, ip):
    return c.post("/api/auth/login", json={"username": "owner", "password": password}, headers={"X-Forwarded-For": ip})


def test_a_stranger_typing_wrong_passwords_does_not_lock_out_the_owner():
    c = make_client()
    for _ in range(6):
        login(c, "wrong password", "203.0.113.9")
    assert login(c, "correct horse", "203.0.113.9").status_code == 429  # the stranger has to wait
    assert login(c, "correct horse", "198.51.100.7").status_code == 200  # you, from your phone: fine


def test_the_real_address_is_the_last_one_render_adds():
    c = make_client()
    for n in range(6):  # an attacker making up a different first address every time
        login(c, "wrong password", f"10.0.0.{n}, 203.0.113.9")
    assert login(c, "correct horse", "1.2.3.4, 203.0.113.9").status_code == 429  # still recognised as the same visitor


def test_guessing_from_many_machines_pauses_that_account():
    c = make_client()
    for n in range(auth_router.MAX_ALL):
        login(c, "wrong password", f"192.0.2.{n % 250}")
    r = login(c, "correct horse", "198.51.100.7")
    assert r.status_code == 429 and "15 minutes" in r.json()["detail"]


def test_old_failed_attempts_are_forgotten():
    c = make_client()
    login(c, "wrong password", "203.0.113.9")
    assert auth_router.FAILS
    old = time.time() - auth_router.WINDOW_ALL - 1
    for key in auth_router.FAILS:
        auth_router.FAILS[key] = [old]
    login(c, "correct horse", "198.51.100.7")
    assert auth_router.FAILS == {}  # nothing left over


def test_without_the_header_it_uses_the_direct_connection():
    c = make_client()
    for _ in range(6):
        c.post("/api/auth/login", json={"username": "owner", "password": "wrong password"})
    assert c.post("/api/auth/login", json={"username": "owner", "password": "correct horse"}).status_code == 429
