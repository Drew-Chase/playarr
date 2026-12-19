// The TV's setup server (android/…/SetupServerModule.kt): the phone app sends
// it the Playarr server to use after scanning the TV's QR code. See
// src/signin/phoneSetup.ts for what the TV does with a request.
import {type EventSubscription, requireOptionalNativeModule} from "expo";

export interface SetupRequest {
    id: number;
    method: string;
    path: string;
    body: string;
}

interface SetupServerModule {
    start(): Promise<{ host: string | null; port: number; key: string }>;
    address(): string | null;
    respond(id: number, status: number, body: string): void;
    stop(): void;
    addListener(event: "onRequest", listener: (request: SetupRequest) => void): EventSubscription;
}

/** Null in a build made before the module was added (or on another platform): the TV then shows no QR code. */
export const SetupServer = requireOptionalNativeModule<SetupServerModule>("SetupServer");
