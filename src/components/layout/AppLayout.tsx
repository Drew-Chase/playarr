import {Outlet} from "react-router-dom";
import Navigation from "../Navigation.tsx";
import MusicBar from "../music/MusicBar.tsx";
import QueueConflictDialog from "../player/QueueConflictDialog.tsx";

export default function AppLayout() {
    return (
        <div className="flex flex-col min-h-screen">
            <Navigation/>
            <QueueConflictDialog/>
            <main className="flex-1 pt-16 pb-[var(--music-bar)]">
                <Outlet/>
            </main>
            <MusicBar/>
        </div>
    );
}
