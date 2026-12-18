// What this TV tells Playarr about itself: the name in the Devices list and
// the platform. The session (@playarr/app-native) gets it as `tvDevice`.
import * as Device from "expo-device";
import type {DeviceInfo} from "@playarr/app-native";

/** This TV, for SessionProvider. */
export const tvDevice: DeviceInfo = {
    name: Device.deviceName || Device.modelName || "Android TV",
    platform: "android-tv",
    noun: "this TV",
};
