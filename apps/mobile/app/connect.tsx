// First run: choose the Playarr server. Typing its address for now; scanning
// the web UI's QR code and servers found on the network sit above it.
import {useState} from "react";
import {KeyboardAvoidingView, Platform, ScrollView, Text, View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import {colors} from "@playarr/theme";
import {Button, Card, Icon, Input} from "@playarr/ui-native";
import {useSession} from "../src/session";
import {checkServer, isInsecureRemote, normalizeAddress} from "../src/servers";

export default function ConnectScreen() {
    const {chooseServer} = useSession();
    const [address, setAddress] = useState("");
    const [checking, setChecking] = useState(false);
    const [error, setError] = useState<string>();
    const normalized = normalizeAddress(address);

    const connect = async () => {
        setChecking(true);
        setError(undefined);
        try {
            await chooseServer(await checkServer(address));
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setChecking(false);
        }
    };

    return (
        <SafeAreaView className="flex-1 bg-background">
            <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
                <ScrollView contentContainerClassName="gap-6 px-5 py-8" keyboardShouldPersistTaps="handled">
                    <View className="gap-3 items-start">
                        <View className="w-14 h-14 rounded-large bg-primary/15 items-center justify-center">
                            <Icon icon="mdi:server-network" size={30} color={colors.primary.DEFAULT}/>
                        </View>
                        <Text className="text-foreground text-3xl font-bold">Connect to Playarr</Text>
                        <Text className="text-default-500 text-base">
                            Your phone talks to your own Playarr server. Nothing goes anywhere else.
                        </Text>
                    </View>

                    <Card title="Type its address" description="The address you open Playarr at in a browser.">
                        <Input
                            value={address}
                            onChangeText={t => {
                                setAddress(t);
                                setError(undefined);
                            }}
                            placeholder="192.168.1.10:3698"
                            autoCapitalize="none"
                            autoCorrect={false}
                            keyboardType="url"
                            returnKeyType="go"
                            onSubmitEditing={() => normalized && void connect()}
                            error={error}
                            description={normalized && isInsecureRemote(normalized)
                                ? "This address isn't on your home network and doesn't use HTTPS, so your sign-in could be read on the way."
                                : undefined}
                        />
                        <View className="flex-row">
                            <Button color="primary" icon="mdi:arrow-right" isLoading={checking} isDisabled={!normalized}
                                    onPress={() => void connect()}>Connect</Button>
                        </View>
                    </Card>
                </ScrollView>
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}
