// Waiting for someone to sign this TV in. Pairing: the TV asks the server for
// a code (src-actix/devices/pair.rs), shows it, and asks every few seconds
// whether it was approved on a phone or at /pair. The Plex PIN: the server
// asks plex.tv for a code to enter at plex.tv/link, and the TV asks whether
// it was entered (POST /auth/pin/{id}/device), as the phone's sign-in does.
// Either way the token goes to the session's signIn. A code that runs out is
// replaced by a new one by itself, a few times, then the screen asks whether
// anyone is still there. Polling pauses while the app is in the background.
import {useCallback, useEffect, useRef, useState} from "react";
import {AppState} from "react-native";
import {ApiError, pairApi, type PairingStart, plexApi} from "@playarr/core";
import {useSession} from "@playarr/app-native";
import {tvDevice} from "../device";

/**
 * A pairing code lasts ten minutes on the server (CODE_TTL in pair.rs). The
 * server's expiresAt is its own clock, which may not agree with the TV's, so
 * the countdown uses the TV's clock from when the code was asked for; the
 * server still decides when it has run out (status answers 404).
 */
const PAIR_LIFETIME_MS = 10 * 60 * 1000;
/** Plex's codes stop working after about fifteen minutes. */
const PIN_LIFETIME_MS = 14 * 60 * 1000;
const PIN_POLL_MS = 2000;
/** How often the minutes left are redrawn. */
const CLOCK_MS = 15_000;
/** The wait before a code that ran out is replaced, so a bad answer can't loop. */
const RENEW_DELAY_MS = 2000;
/** Codes replaced by themselves before asking whether anyone is still there. */
const MAX_RENEWALS = 3;
/** A kept code is reused (after switching methods, or coming back to the app) only with this much time left. */
const REUSE_MARGIN_MS = 60_000;

/** The time now, redrawn every CLOCK_MS, for "expires in N min". */
export function useClock() {
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), CLOCK_MS);
        return () => clearInterval(t);
    }, []);
    return now;
}

/** "Expires in 7 min", from a Unix ms time on this TV's clock. */
export function expiresIn(at: number, now: number): string {
    // The clock redraws only every CLOCK_MS, so a code asked for since then would count from before it existed
    const minutes = Math.ceil((at - Math.max(now, Date.now())) / 60_000);
    return minutes > 1 ? `This code expires in ${minutes} minutes` : "This code expires in a minute";
}

function message(err: unknown, fallback: string): string {
    return err instanceof Error && err.message ? err.message : fallback;
}

/** What a poll says: ask again in `ms`, stop (signed in), or a token was given but the account didn't load. */
type PollResult = number | "done" | "account";

interface Running<T> {
    code: T;
    poll: () => Promise<PollResult>;
    /** Unix ms on this TV's clock. */
    deadline: number;
}

/**
 * The loop both share: `begin` asks for a code and returns how to poll it.
 * A new start, a pause (disabled, or the app in the background) or
 * unmounting stops the previous loop (by generation). A paused code is kept
 * and polled again on return while it has time left.
 */
function useCodeLoop<T>(enabled: boolean, begin: () => Promise<Running<T>>) {
    const {refreshUser} = useSession();
    const [code, setCode] = useState<T | null>(null);
    const [expiresAt, setExpiresAt] = useState(0);
    const [error, setError] = useState<string | null>(null);
    /** Signed in, but the account didn't load: retrying loads it, not a new code. */
    const [account, setAccount] = useState(false);
    /** Stopped renewing: waiting for someone to ask for a new code. */
    const [idle, setIdle] = useState(false);
    const [starting, setStarting] = useState(false);
    const generation = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const running = useRef<Running<T> | null>(null);
    const renewals = useRef(0);
    const latest = useRef(begin);
    latest.current = begin;

    const stop = useCallback(() => {
        generation.current += 1;
        if (timer.current) clearTimeout(timer.current);
        timer.current = undefined;
    }, []);

    // Polls the running code under a new generation; start is passed in so the two can call each other.
    const poll = useCallback((run: Running<T>, restart: (auto: boolean) => void) => {
        stop();
        const gen = generation.current;
        const tick = async () => {
            if (gen !== generation.current) return;
            let next: PollResult;
            try {
                next = await run.poll();
            } catch (err) {
                if (gen !== generation.current) return;
                // Expired or gone: a new code by itself, after a moment, a few times
                if (err instanceof ApiError && err.status === 404) {
                    running.current = null;
                    if (renewals.current >= MAX_RENEWALS) {
                        setCode(null);
                        setIdle(true);
                        return;
                    }
                    renewals.current += 1;
                    timer.current = setTimeout(() => restart(true), RENEW_DELAY_MS);
                    return;
                }
                // A blip on the network: keep asking
                next = 5000;
            }
            if (gen !== generation.current) return;
            if (next === "done") {
                running.current = null;
                return;
            }
            if (next === "account") {
                // The code is used up on the server, and the token is kept: retry the account, not the code
                running.current = null;
                setAccount(true);
                setError("Signed in, but couldn't load your account. Try again.");
                return;
            }
            timer.current = setTimeout(() => void tick(), next);
        };
        void tick();
    }, [stop]);

    const start = useCallback(async (auto = false) => {
        stop();
        const gen = generation.current;
        if (!auto) renewals.current = 0;
        running.current = null;
        setStarting(true);
        setError(null);
        setAccount(false);
        setIdle(false);
        try {
            const run = await latest.current();
            if (gen !== generation.current) return;
            running.current = run;
            setCode(run.code);
            setExpiresAt(run.deadline);
            setStarting(false);
            // Polling takes a new generation of its own
            poll(run, a => void start(a));
        } catch (err) {
            if (gen !== generation.current) return;
            setCode(null);
            setError(message(err, "Couldn't get a code from the server."));
            setStarting(false);
        }
    }, [poll, stop]);

    /** Poll the kept code again if it has time left, or ask for a new one. */
    const resume = useCallback(() => {
        const run = running.current;
        if (run && Date.now() < run.deadline - REUSE_MARGIN_MS) poll(run, a => void start(a));
        else void start(true);
    }, [poll, start]);

    // Waiting for the account, or for someone to ask for a new code, isn't resumed by itself
    const waiting = account || idle;
    const waitingRef = useRef(waiting);
    waitingRef.current = waiting;

    useEffect(() => {
        if (!enabled) {
            // Paused: keep the code to come back to
            stop();
            return;
        }
        if (!waitingRef.current) resume();
        const sub = AppState.addEventListener("change", s => {
            if (s !== "active") stop();
            else if (!waitingRef.current) resume();
        });
        return () => {
            sub.remove();
            stop();
        };
    }, [enabled, resume, stop]);

    /** Try again: load the account if a token was given, otherwise a new code. */
    const retry = useCallback(async () => {
        if (!account) return start();
        setStarting(true);
        try {
            const ok = await refreshUser();
            if (!ok) setError("Still couldn't load your account. Check the server, then try again.");
        } finally {
            setStarting(false);
        }
    }, [account, refreshUser, start]);

    return {code, expiresAt, error, account, idle, starting, refresh: () => start(), retry};
}

/** A pairing code to show, kept current until someone approves it. */
export function usePairing(enabled: boolean) {
    const {signIn} = useSession();
    return useCodeLoop<PairingStart>(enabled, async () => {
        const asked = Date.now();
        const pairing = await pairApi.start(tvDevice.name, tvDevice.platform);
        const every = Math.max(2, pairing.interval || 3) * 1000;
        return {
            code: pairing,
            deadline: asked + PAIR_LIFETIME_MS,
            poll: async () => {
                const status = await pairApi.status(pairing.code, pairing.secret);
                if (status.status === "approved") return (await signIn(status.token)) ? "done" : "account";
                return every;
            },
        };
    });
}

/** A Plex PIN to enter at plex.tv/link, kept current until it is entered. */
export function usePlexPin(enabled: boolean) {
    const {signIn} = useSession();
    return useCodeLoop<{ id: number; code: string }>(enabled, async () => {
        const pin = await plexApi.requestPin();
        const until = Date.now() + PIN_LIFETIME_MS;
        return {
            code: pin,
            deadline: until,
            poll: async () => {
                // Plex's own lifetime, timed from when this TV asked for it
                if (Date.now() >= until) throw new ApiError("expired", 404);
                const claim = await pairApi.claimPlexPin(pin.id, tvDevice.name, tvDevice.platform);
                if (claim.claimed && claim.token) return (await signIn(claim.token)) ? "done" : "account";
                return PIN_POLL_MS;
            },
        };
    });
}
