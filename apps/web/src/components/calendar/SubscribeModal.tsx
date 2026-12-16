import {Button, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useState} from "react";
import {toast} from "sonner";
import {useCalendarFeed, useCalendarFeedActions} from "../../hooks/useCalendar.ts";

const date = (t: number) => new Date(t * 1000).toLocaleString(undefined, {month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"});

/**
 * Subscribe to the calendar from Google Calendar, Apple Calendar, Outlook
 * and the like, by a private link. The link can be replaced (the old one
 * stops working) or turned off.
 */
export default function SubscribeModal({onClose}: { onClose: () => void }) {
    const {data: feed, isLoading, error} = useCalendarFeed(true);
    const {create, remove} = useCalendarFeedActions();
    const [confirm, setConfirm] = useState<"replace" | "off" | null>(null);
    const url = feed ? `${window.location.origin}${feed.path}` : "";
    const webcal = url.replace(/^https?:/, "webcal:");

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            toast.success("Link copied");
        } catch {
            toast.error("Couldn't copy; select the link and copy it yourself");
        }
    };

    return (
        <Modal isOpen onClose={onClose} size="lg">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-1">
                    <span>Subscribe to this calendar</span>
                    <span className="text-sm font-normal text-default-500">
                        See upcoming episodes and movie releases in Google Calendar, Apple Calendar, Outlook or any app that takes an iCal link.
                    </span>
                </ModalHeader>
                <ModalBody className="gap-4">
                    {isLoading ? <div className="flex justify-center py-6"><Spinner/></div>
                        : error ? <p className="text-sm text-warning">{(error as Error).message}</p>
                            : !feed ? (
                                <div className="flex flex-col items-center text-center gap-3 py-4">
                                    <div className="w-14 h-14 rounded-2xl bg-content2 flex items-center justify-center">
                                        <Icon icon="mdi:calendar-sync-outline" width="28" className="text-primary"/>
                                    </div>
                                    <p className="text-sm text-default-500 max-w-sm">
                                        Playarr makes a private link for you. Anyone with it can see the calendar, so keep it to yourself.
                                    </p>
                                    <Button color="primary" isLoading={create.isPending} onPress={() => create.mutate()}
                                            startContent={!create.isPending && <Icon icon="mdi:link-plus" width="18"/>}>Make my link</Button>
                                </div>
                            ) : (
                                <>
                                    <div className="flex gap-2">
                                        <Input readOnly value={url} aria-label="Calendar link" size="sm" onFocus={e => e.currentTarget.select()}
                                               classNames={{input: "font-mono text-xs"}}/>
                                        <Button size="sm" color="primary" variant="flat" className="h-10 shrink-0" onPress={copy}
                                                startContent={<Icon icon="mdi:content-copy" width="16"/>}>Copy</Button>
                                    </div>
                                    <div className="grid sm:grid-cols-2 gap-2">
                                        <Button as="a" href={webcal} variant="flat" startContent={<Icon icon="mdi:calendar-import" width="18"/>}>
                                            Open in calendar app
                                        </Button>
                                        <Button as="a" target="_blank" rel="noreferrer" variant="flat"
                                                href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`}
                                                startContent={<Icon icon="mdi:google" width="18"/>}>
                                            Add to Google Calendar
                                        </Button>
                                    </div>
                                    <ul className="text-xs text-default-500 flex flex-col gap-1 list-disc pl-4">
                                        <li>Covers the last 2 weeks and the next 3 months. Calendar apps check it again every hour or so.</li>
                                        <li>Made {date(feed.created_at)}. {feed.last_used_at ? `Last read by a calendar app ${date(feed.last_used_at)}.` : "No calendar app has read it yet."}</li>
                                    </ul>
                                    {confirm && (
                                        <div className="rounded-xl bg-warning/10 ring-1 ring-warning/30 p-3 flex flex-col gap-2">
                                            <p className="text-sm">
                                                {confirm === "replace"
                                                    ? "The current link will stop working. Calendars subscribed to it need the new one."
                                                    : "The link will stop working and calendars subscribed to it stop updating."}
                                            </p>
                                            <div className="flex justify-end gap-2">
                                                <Button size="sm" variant="light" onPress={() => setConfirm(null)}>Keep it</Button>
                                                <Button size="sm" color={confirm === "off" ? "danger" : "warning"}
                                                        isLoading={create.isPending || remove.isPending}
                                                        onPress={() => (confirm === "replace" ? create : remove).mutate(undefined, {
                                                            onSuccess: () => {
                                                                setConfirm(null);
                                                                if (confirm === "replace") toast.success("New link made; the old one no longer works");
                                                            },
                                                        })}>
                                                    {confirm === "replace" ? "Make a new link" : "Turn it off"}
                                                </Button>
                                            </div>
                                        </div>
                                    )}
                                </>
                            )}
                </ModalBody>
                <ModalFooter className="justify-between">
                    <div className="flex gap-1">
                        {feed && !confirm && (
                            <>
                                <Button size="sm" variant="light" onPress={() => setConfirm("replace")} startContent={<Icon icon="mdi:refresh" width="16"/>}>New link</Button>
                                <Button size="sm" variant="light" color="danger" onPress={() => setConfirm("off")} startContent={<Icon icon="mdi:link-off" width="16"/>}>Turn off</Button>
                            </>
                        )}
                    </div>
                    <Button variant="light" onPress={onClose}>Done</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
