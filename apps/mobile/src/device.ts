// What this phone tells Playarr about itself: the name in the Devices list and
// the platform. The session (@playarr/app-native) gets it as `phoneDevice`.
import {Platform} from "react-native";
import * as Device from "expo-device";
import type {DeviceInfo} from "@playarr/app-native";

/** The name this device shows in Playarr's Devices list. */
export function deviceName(): string {
    return Device.deviceName || Device.modelName || (Platform.OS === "ios" ? "iPhone" : "Android phone");
}

/** The platform this device reports to Playarr. */
export const devicePlatform = Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "web";

/** This phone, for SessionProvider. */
export const phoneDevice: DeviceInfo = {name: deviceName(), platform: devicePlatform, noun: "your phone"};
