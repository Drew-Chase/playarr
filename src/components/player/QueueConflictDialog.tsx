import {useRef} from "react";
import {Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader} from "@heroui/react";
import {usePlayer} from "../../providers/PlayerProvider.tsx";
import type {PendingPlay} from "../../providers/PlayerProvider.tsx";

/**
 * Asks what to do with an active queue when a new item is started.
 * Mounted in the app layout and on the player page, where play requests start.
 */
export default function QueueConflictDialog() {
    const {pendingQueueConflict, resolveQueueConflict, queue} = usePlayer();

    // Keep the last request so the dialog text doesn't blank out while it fades
    const lastRef = useRef<PendingPlay | null>(null);
    if (pendingQueueConflict) lastRef.current = pendingQueueConflict;
    const title = lastRef.current?.item.title ?? "";

    return (
        <Modal
            isOpen={!!pendingQueueConflict}
            onClose={() => resolveQueueConflict("cancel")}
            size="md"
            backdrop="blur"
            placement="center"
            classNames={{wrapper: "z-[200]", backdrop: "z-[200]"}}
        >
            <ModalContent>
                <ModalHeader>You have a queue</ModalHeader>
                <ModalBody>
                    <p className="text-sm">
                        Starting <span className="font-semibold">{title}</span> will interrupt your queue of {queue.length} item{queue.length !== 1 ? "s" : ""}.
                    </p>
                    <ul className="mt-2 list-disc pl-5 text-xs text-default-400 space-y-1">
                        <li><span className="text-default-200">Play now, keep queue</span>: plays this item, then the queue continues where you left off.</li>
                        <li><span className="text-default-200">Clear queue and play</span>: removes the queue and plays this item.</li>
                    </ul>
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={() => resolveQueueConflict("cancel")}>Cancel</Button>
                    <Button variant="flat" onPress={() => resolveQueueConflict("replace")}>Clear queue and play</Button>
                    <Button color="primary" onPress={() => resolveQueueConflict("keep")}>Play now, keep queue</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
