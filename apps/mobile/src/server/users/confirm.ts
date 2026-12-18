// The Users group's confirmation, a system alert on the phone.
import {Alert} from "react-native";

/** Ask before doing something that can't be taken back or that changes who may do what. */
export function confirm(title: string, message: string, action: string, onConfirm: () => void) {
    Alert.alert(title, message, [
        {text: "Cancel", style: "cancel"},
        {text: action, style: "destructive", onPress: onConfirm},
    ]);
}
