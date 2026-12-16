import React from "react";
import {Link, useLocation, useNavigate} from "react-router-dom";
import {Badge, Button, Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Navbar, NavbarBrand, NavbarContent, NavbarItem, NavbarMenu, NavbarMenuItem, NavbarMenuToggle, useDisclosure} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useAuth} from "../providers/AuthProvider.tsx";
import {useNowPlaying} from "../hooks/useArr.ts";
import {countActiveDownloads, useDownloads} from "../hooks/useDownloads.ts";
import {useWatchPartyContext} from "../providers/WatchPartyProvider.tsx";
import {useLibraries} from "../hooks/usePlex.ts";
import {useRequestSummary} from "../hooks/useRequests.ts";
import {navigationLibraries, usePreferences, type SavedView} from "../lib/preferences.ts";
import {useServerHome} from "../pages/Server.tsx";
import DownloadsModal from "./downloads/DownloadsModal.tsx";
import Logo from "./Logo.tsx";
import ProfileSwitcher, {useProfiles} from "./ProfileSwitcher.tsx";

/** True once the page has scrolled past a few pixels; drives the navbar's transparent → frosted switch. */
function useScrolled(threshold = 8)
{
    const [scrolled, setScrolled] = React.useState(() => typeof window !== "undefined" && window.scrollY > threshold);
    React.useEffect(() =>
    {
        const onScroll = () => setScrolled(window.scrollY > threshold);
        onScroll();
        window.addEventListener("scroll", onScroll, {passive: true});
        return () => window.removeEventListener("scroll", onScroll);
    }, [threshold]);
    return scrolled;
}

const pillClass = (active: boolean) =>
    `px-3.5 py-1.5 rounded-full text-sm font-semibold transition-colors ${
        active ? "bg-white/15 text-white" : "text-white/75 hover:text-white hover:bg-white/10"
    }`;

/**
 * Opens the Activity page. For the owner it also counts the streams playing on
 * the server, switching to the accent colour while anyone is watching.
 */
function ActivityButton({active, showCount}: { active: boolean; showCount: boolean }) {
    const navigate = useNavigate();
    const home = useServerHome();
    const {data: sessions} = useNowPlaying(showCount);
    const watching = sessions?.length ?? 0;
    const label = watching > 0 ? `Activity (${watching} watching)` : "Activity";
    if (watching === 0) {
        return (
            <Button isIconOnly variant="light" size="sm" radius="full" className="text-white/85" aria-label={label}
                    onPress={() => navigate(home)} data-href={home}>
                <Icon icon="mdi:pulse" width="20" className={active ? "text-primary" : undefined}/>
            </Button>
        );
    }
    return (
        <Button variant="light" size="sm" radius="full" aria-label={label} title={label}
                className="min-w-0 h-8 gap-1.5 pl-2.5 pr-0.5"
                onPress={() => navigate("/server/now-playing")} data-href="/server/now-playing">
            <span className="text-primary text-sm font-semibold tabular-nums">{watching}</span>
            <span className="w-7 h-7 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                <Icon icon="mdi:pulse" width="18"/>
            </span>
        </Button>
    );
}

export default function Navigation()
{
    const [isMenuOpen, setIsMenuOpen] = React.useState(false);
    const navigate = useNavigate();
    const location = useLocation();
    const {user, isAuthenticated, can, logout} = useAuth();
    const canSeeActivity = can("activity.view") || can("dashboard.view");
    const canSeeDownloads = can("activity.view");
    const watchParty = useWatchPartyContext();
    const {data: libraries} = useLibraries();
    const serverHome = useServerHome();
    const requestsPath = can("requests.manage") ? "/server/requests" : can("arr.request") ? "/server/my-requests" : null;
    const requestsLabel = can("requests.manage") ? "Requests" : "My requests";
    const waiting = useRequestSummary().data?.pending;
    const settingsPath = can("settings.manage") ? "/server/plex" : "/server/playback";
    const {isOpen: isDownloadsOpen, onOpen: onDownloadsOpen, onClose: onDownloadsClose} = useDisclosure();
    const {isOpen: isSignOutOpen, onOpen: onSignOutOpen, onClose: onSignOutClose} = useDisclosure();
    const {canSwitch} = useProfiles();
    const {isOpen: isProfilesOpen, onOpen: onProfilesOpen, onClose: onProfilesClose} = useDisclosure();
    // Background poll (every 5s) so the navbar chip can show how many downloads are active
    const {data: downloadStatus} = useDownloads(isAuthenticated && canSeeDownloads, 5000);
    const activeDownloads = countActiveDownloads(downloadStatus);

    const isActive = (path: string) => location.pathname === path;
    const scrolled = useScrolled();
    const solid = scrolled || isMenuOpen;

    // The user's order, pins and hidden libraries (Server › Home & navigation).
    const {navigation: navPrefs, views} = usePreferences();
    const pinnedViews = views.filter(v => v.pinned && libraries?.some(l => l.key === v.sectionId));
    const viewPath = (v: SavedView) => `/library/${v.sectionId}?${v.query}`;
    const here = location.pathname + location.search;
    // A pinned view is its own destination, so its library's pill stays off there
    const onView = pinnedViews.some(v => viewPath(v) === here);
    const inLibrary = (key: string) => !onView && location.pathname === `/library/${key}`;
    const {visible: navLibraries, pinned: pinnedLibraries, unpinned} = navigationLibraries(libraries, navPrefs);
    const movieLibraries = unpinned.filter(l => l.type === "movie");
    const tvLibraries = unpinned.filter(l => l.type === "show");

    return (
        <>
            <Navbar
                onMenuOpenChange={setIsMenuOpen}
                maxWidth="full"
                isBlurred={false}
                className={`fixed top-0 z-[20] h-16 transition-[background-color,box-shadow,backdrop-filter] duration-300 ${
                    solid
                        ? "glass shadow-[0_1px_0_0_rgba(255,255,255,0.06)]"
                        : "bg-transparent shadow-none"
                }`}
                classNames={{wrapper: "px-4 md:px-8 lg:px-12"}}
            >
                <NavbarContent>
                    <NavbarMenuToggle aria-label={isMenuOpen ? "Close menu" : "Open menu"} className="md:hidden"/>
                    <NavbarBrand>
                        <Link to="/" className="flex items-center" aria-label="Playarr home">
                            <Logo size={30}/>
                        </Link>
                    </NavbarBrand>
                </NavbarContent>

                <NavbarContent className="hidden md:flex gap-1" justify="center">
                    <NavbarItem>
                        <Link
                            to="/"
                            className={pillClass(isActive("/"))}
                        >
                            Home
                        </Link>
                    </NavbarItem>

                    {pinnedLibraries.map(lib => (
                        <NavbarItem key={`pin-${lib.key}`}>
                            <Link to={`/library/${lib.key}`} className={pillClass(inLibrary(lib.key))}>
                                {lib.title}
                            </Link>
                        </NavbarItem>
                    ))}

                    {pinnedViews.map(v => (
                        <NavbarItem key={`view-${v.id}`}>
                            <Link to={viewPath(v)} className={pillClass(viewPath(v) === here)}>{v.name}</Link>
                        </NavbarItem>
                    ))}

                    {movieLibraries.length === 1 ? (
                        <NavbarItem>
                            <Link
                                to={`/library/${movieLibraries[0].key}`}
                                className={pillClass(inLibrary(movieLibraries[0].key))}
                            >
                                {movieLibraries[0].title}
                            </Link>
                        </NavbarItem>
                    ) : movieLibraries.length > 1 ? (
                        <Dropdown>
                            <NavbarItem>
                                <DropdownTrigger>
                                    <Button
                                        variant="light"
                                        size="sm"
                                        radius="full"
                                        className={`h-auto min-w-0 ${pillClass(movieLibraries.some(l => inLibrary(l.key)))}`}
                                        endContent={<Icon icon="mdi:chevron-down" width="16"/>}
                                    >
                                        Movies
                                    </Button>
                                </DropdownTrigger>
                            </NavbarItem>
                            <DropdownMenu aria-label="Movie Libraries">
                                {movieLibraries.map((lib) => (
                                    <DropdownItem key={lib.key} onPress={() => navigate(`/library/${lib.key}`)} data-href={`/library/${lib.key}`}>
                                        {lib.title}
                                    </DropdownItem>
                                ))}
                            </DropdownMenu>
                        </Dropdown>
                    ) : null}

                    {tvLibraries.length === 1 ? (
                        <NavbarItem>
                            <Link
                                to={`/library/${tvLibraries[0].key}`}
                                className={pillClass(inLibrary(tvLibraries[0].key))}
                            >
                                {tvLibraries[0].title}
                            </Link>
                        </NavbarItem>
                    ) : tvLibraries.length > 1 ? (
                        <Dropdown>
                            <NavbarItem>
                                <DropdownTrigger>
                                    <Button
                                        variant="light"
                                        size="sm"
                                        radius="full"
                                        className={`h-auto min-w-0 ${pillClass(tvLibraries.some(l => inLibrary(l.key)))}`}
                                        endContent={<Icon icon="mdi:chevron-down" width="16"/>}
                                    >
                                        TV Shows
                                    </Button>
                                </DropdownTrigger>
                            </NavbarItem>
                            <DropdownMenu aria-label="TV Libraries">
                                {tvLibraries.map((lib) => (
                                    <DropdownItem key={lib.key} onPress={() => navigate(`/library/${lib.key}`)} data-href={`/library/${lib.key}`}>
                                        {lib.title}
                                    </DropdownItem>
                                ))}
                            </DropdownMenu>
                        </Dropdown>
                    ) : null}

                    <NavbarItem>
                        <Link
                            to="/calendar"
                            className={pillClass(isActive("/calendar"))}
                        >
                            Calendar
                        </Link>
                    </NavbarItem>
                    {isAuthenticated && !user?.isGuest && (
                        <NavbarItem>
                            <Link to="/watchlist" className={pillClass(isActive("/watchlist"))}>Watchlist</Link>
                        </NavbarItem>
                    )}
                </NavbarContent>

                <NavbarContent justify="end">
                    {canSeeActivity ? (
                        <NavbarItem>
                            <ActivityButton active={location.pathname.startsWith("/server")} showCount={can("dashboard.view")}/>
                        </NavbarItem>
                    ) : null}
                    <NavbarItem>
                        <Button
                            isIconOnly
                            variant="light"
                            size="sm"
                            radius="full"
                            className="text-white/85"
                            aria-label="Search"
                            onPress={() => navigate("/search")}
                            data-href="/search"
                        >
                            <Icon icon="mdi:magnify" width="20" className={isActive("/search") ? "text-primary" : undefined}/>
                        </Button>
                    </NavbarItem>
                    {canSeeDownloads && <NavbarItem>
                        <Badge
                            content={activeDownloads}
                            color="primary"
                            size="sm"
                            isInvisible={activeDownloads === 0}
                            placement="top-right"
                            shape="circle"
                        >
                            <Button
                                isIconOnly
                                variant="light"
                                size="sm"
                                radius="full"
                                className="text-white/85"
                                aria-label={activeDownloads > 0 ? `Downloads (${activeDownloads} active)` : "Downloads"}
                                onPress={onDownloadsOpen}
                            >
                                <Icon icon="mdi:download" width="20"/>
                            </Button>
                        </Badge>
                    </NavbarItem>}
                    {isAuthenticated && user && (
                        <Dropdown>
                            <DropdownTrigger>
                                <Button isIconOnly variant="light" size="sm" radius="full" className="ml-1 ring-2 ring-white/10 hover:ring-primary/60 transition">
                                    {user.thumb ? (
                                        <img src={user.thumb} alt={user.title} className="w-8 h-8 rounded-full"/>
                                    ) : (
                                        <Icon icon="mdi:account-circle" width="28"/>
                                    )}
                                </Button>
                            </DropdownTrigger>
                            <DropdownMenu aria-label="User menu">
                                {[
                                    <DropdownSection key="watch-party-section" title={"Watch Party"} showDivider>
                                        {(watchParty?.isInParty ? [
                                            <DropdownItem key="leave-party" color="warning" className="text-warning"
                                                          onPress={watchParty.leaveParty}
                                                          startContent={<Icon icon="mdi:exit-run" width="18"/>}>
                                                Leave Watch Party
                                            </DropdownItem>,
                                            watchParty.isHost && (
                                                <DropdownItem key="close-party" color="danger" className="text-danger"
                                                              onPress={watchParty.closeParty}
                                                              startContent={<Icon icon="mdi:close-circle" width="18"/>}>
                                                    Close Watch Party
                                                </DropdownItem>
                                            )
                                        ] : [
                                            <DropdownItem key="create-party"
                                                          onPress={watchParty?.openCreateModal}
                                                          startContent={<Icon icon="mdi:plus-circle" width="18"/>}>
                                                Create Watch Party
                                            </DropdownItem>,
                                            <DropdownItem key="join-party"
                                                          onPress={watchParty?.openJoinModal}
                                                          startContent={<Icon icon="mdi:account-group" width="18"/>}>
                                                Join Watch Party
                                            </DropdownItem>
                                        ]).filter((item): item is React.ReactElement => !!item)}
                                    </DropdownSection>,
                                    canSwitch && (
                                        <DropdownItem key="profiles" onPress={onProfilesOpen}
                                                      startContent={<Icon icon="mdi:account-switch" width="18"/>}>
                                            Switch profile
                                        </DropdownItem>
                                    ),
                                    requestsPath && (
                                        <DropdownItem key="requests" onPress={() => navigate(requestsPath)}
                                                      endContent={!!waiting && <span className="rounded-full bg-primary/15 text-primary text-xs font-semibold px-2 py-0.5 tabular-nums">{waiting}</span>}
                                                      startContent={<Icon icon="mdi:inbox-arrow-down-outline" width="18"/>}>
                                            {requestsLabel}
                                        </DropdownItem>
                                    ),
                                    can("users.manage") && (
                                        <DropdownItem key="users" onPress={() => navigate("/server/users")}
                                                      startContent={<Icon icon="mdi:account-key" width="18"/>}>
                                            Users &amp; roles
                                        </DropdownItem>
                                    ),
                                    (
                                        <DropdownItem key="customize" onPress={() => navigate("/?edit=1")}
                                                      startContent={<Icon icon="mdi:view-dashboard-edit-outline" width="18"/>}>
                                            Customize Home &amp; navigation
                                        </DropdownItem>
                                    ),
                                    (
                                        <DropdownItem key="settings" onPress={() => navigate(settingsPath)}
                                                      startContent={<Icon icon="mdi:cog" width="18"/>}>
                                            Settings
                                        </DropdownItem>
                                    ),
                                    <DropdownItem key="logout" color="danger" className="text-danger"
                                                  onPress={onSignOutOpen}
                                                  startContent={<Icon icon="mdi:logout" width="18"/>}>
                                        Sign Out
                                    </DropdownItem>
                                ].filter((item): item is React.ReactElement => !!item)}
                            </DropdownMenu>
                        </Dropdown>
                    )}
                </NavbarContent>

                <NavbarMenu className="glass pt-4 gap-1">
                    <NavbarMenuItem>
                        <Link
                            to="/"
                            className={`flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium ${
                                isActive("/") ? "text-primary" : "text-foreground"
                            }`}
                            onClick={() => setIsMenuOpen(false)}
                        >
                            Home
                        </Link>
                    </NavbarMenuItem>
                    {navLibraries.map((lib) => (
                        <NavbarMenuItem key={lib.key}>
                            <Link
                                to={`/library/${lib.key}`}
                                className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-foreground"
                                onClick={() => setIsMenuOpen(false)}
                            >
                                <Icon
                                    icon={lib.type === "movie" ? "mdi:movie" : lib.type === "show" ? "mdi:television" : "mdi:folder"}
                                    width="18"
                                />
                                {lib.title}
                            </Link>
                        </NavbarMenuItem>
                    ))}
                    {pinnedViews.map(v => (
                        <NavbarMenuItem key={v.id}>
                            <Link
                                to={viewPath(v)}
                                className={`flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium ${viewPath(v) === here ? "text-primary" : "text-foreground"}`}
                                onClick={() => setIsMenuOpen(false)}
                            >
                                <Icon icon="mdi:bookmark-outline" width="18"/>
                                {v.name}
                            </Link>
                        </NavbarMenuItem>
                    ))}
                    <NavbarMenuItem>
                        <Link
                            to="/calendar"
                            className={`flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium ${
                                isActive("/calendar") ? "text-primary" : "text-foreground"
                            }`}
                            onClick={() => setIsMenuOpen(false)}
                        >
                            <Icon icon="mdi:calendar" width="18"/>
                            Calendar
                        </Link>
                    </NavbarMenuItem>
                    {isAuthenticated && !user?.isGuest && (
                        <NavbarMenuItem>
                            <Link
                                to="/watchlist"
                                className={`flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium ${
                                    isActive("/watchlist") ? "text-primary" : "text-foreground"
                                }`}
                                onClick={() => setIsMenuOpen(false)}
                            >
                                <Icon icon="mdi:bookmark-multiple-outline" width="18"/>
                                Watchlist
                            </Link>
                        </NavbarMenuItem>
                    )}
                    {canSeeActivity && (
                        <NavbarMenuItem>
                            <Link
                                to={serverHome}
                                className={`flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium ${
                                    location.pathname.startsWith("/server") ? "text-primary" : "text-foreground"
                                }`}
                                onClick={() => setIsMenuOpen(false)}
                            >
                                <Icon icon="mdi:pulse" width="18"/>
                                Activity
                            </Link>
                        </NavbarMenuItem>
                    )}
                    <NavbarMenuItem>
                        <Link
                            to="/search"
                            className={`flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium ${
                                isActive("/search") ? "text-primary" : "text-foreground"
                            }`}
                            onClick={() => setIsMenuOpen(false)}
                        >
                            <Icon icon="mdi:magnify" width="18"/>
                            Search
                        </Link>
                    </NavbarMenuItem>
                    {canSeeDownloads && <NavbarMenuItem>
                        <button
                            className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-foreground"
                            onClick={() =>
                            {
                                setIsMenuOpen(false);
                                onDownloadsOpen();
                            }}
                        >
                            <Icon icon="mdi:download" width="18"/>
                            Downloads
                            {activeDownloads > 0 && (
                                <span className="ml-auto text-xs font-semibold text-primary">{activeDownloads} active</span>
                            )}
                        </button>
                    </NavbarMenuItem>}
                    {watchParty?.isInParty ? (
                        <>
                            <NavbarMenuItem>
                                <button
                                    className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-warning"
                                    onClick={() =>
                                    {
                                        setIsMenuOpen(false);
                                        watchParty.leaveParty();
                                    }}
                                >
                                    <Icon icon="mdi:exit-run" width="18"/>
                                    Leave Watch Party
                                </button>
                            </NavbarMenuItem>
                            {watchParty.isHost && (
                                <NavbarMenuItem>
                                    <button
                                        className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-danger"
                                        onClick={() =>
                                        {
                                            setIsMenuOpen(false);
                                            watchParty.closeParty();
                                        }}
                                    >
                                        <Icon icon="mdi:close-circle" width="18"/>
                                        Close Watch Party
                                    </button>
                                </NavbarMenuItem>
                            )}
                        </>
                    ) : (
                        <>
                            <NavbarMenuItem>
                                <button
                                    className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-foreground"
                                    onClick={() =>
                                    {
                                        setIsMenuOpen(false);
                                        watchParty?.openCreateModal();
                                    }}
                                >
                                    <Icon icon="mdi:plus-circle" width="18"/>
                                    Create Watch Party
                                </button>
                            </NavbarMenuItem>
                            <NavbarMenuItem>
                                <button
                                    className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-foreground"
                                    onClick={() =>
                                    {
                                        setIsMenuOpen(false);
                                        watchParty?.openJoinModal();
                                    }}
                                >
                                    <Icon icon="mdi:account-group" width="18"/>
                                    Join Watch Party
                                </button>
                            </NavbarMenuItem>
                        </>
                    )}
                    {canSwitch && (
                        <NavbarMenuItem>
                            <button
                                className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-foreground"
                                onClick={() => {
                                    setIsMenuOpen(false);
                                    onProfilesOpen();
                                }}
                            >
                                <Icon icon="mdi:account-switch" width="18"/>
                                Switch profile
                            </button>
                        </NavbarMenuItem>
                    )}
                    {requestsPath && (
                        <NavbarMenuItem>
                            <Link
                                to={requestsPath}
                                className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-foreground"
                                onClick={() => setIsMenuOpen(false)}
                            >
                                <Icon icon="mdi:inbox-arrow-down-outline" width="18"/>
                                {requestsLabel}
                                {!!waiting && <span className="rounded-full bg-primary/15 text-primary text-xs font-semibold px-2 py-0.5 tabular-nums">{waiting}</span>}
                            </Link>
                        </NavbarMenuItem>
                    )}
                    {can("users.manage") && (
                        <NavbarMenuItem>
                            <Link
                                to="/server/users"
                                className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-foreground"
                                onClick={() => setIsMenuOpen(false)}
                            >
                                <Icon icon="mdi:account-key" width="18"/>
                                Users &amp; roles
                            </Link>
                        </NavbarMenuItem>
                    )}
                    <NavbarMenuItem>
                        <Link
                            to={settingsPath}
                            className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-foreground"
                            onClick={() => setIsMenuOpen(false)}
                        >
                            <Icon icon="mdi:cog" width="18"/>
                            Settings
                        </Link>
                    </NavbarMenuItem>
                    <NavbarMenuItem>
                        <button
                            className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl hover:bg-white/5 font-medium text-danger"
                            onClick={() =>
                            {
                                setIsMenuOpen(false);
                                onSignOutOpen();
                            }}
                        >
                            <Icon icon="mdi:logout" width="18"/>
                            Sign Out
                        </button>
                    </NavbarMenuItem>
                </NavbarMenu>
            </Navbar>
            <ProfileSwitcher isOpen={isProfilesOpen} onClose={onProfilesClose}/>
            <DownloadsModal isOpen={isDownloadsOpen} onClose={onDownloadsClose}/>
            <Modal isOpen={isSignOutOpen} onClose={onSignOutClose} size="sm">
                <ModalContent>
                    <ModalHeader>Sign Out</ModalHeader>
                    <ModalBody>
                        <p>Are you sure you want to sign out?</p>
                    </ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={onSignOutClose}>Cancel</Button>
                        <Button color="danger" onPress={() =>
                        {
                            onSignOutClose();
                            logout();
                        }}>
                            Sign Out
                        </Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </>
    );
}
