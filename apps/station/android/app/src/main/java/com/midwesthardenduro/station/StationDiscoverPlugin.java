package com.midwesthardenduro.station;

import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

@CapacitorPlugin(name = "StationDiscover")
public class StationDiscoverPlugin extends Plugin {
    @PluginMethod
    public void deviceName(PluginCall call) {
        JSObject result = new JSObject();
        String model = Build.MODEL == null ? "Station phone" : Build.MODEL;
        result.put("name", model.length() > 40 ? model.substring(0, 40) : model);
        call.resolve(result);
    }

    @PluginMethod
    public void listen(PluginCall call) {
        int timeoutMs = call.getInt("timeoutMs", 2500);
        new Thread(() -> {
            DatagramSocket socket = null;
            try {
                socket = new DatagramSocket(null);
                socket.setReuseAddress(true);
                socket.setBroadcast(true);
                socket.bind(new InetSocketAddress(8789));
                socket.setSoTimeout(timeoutMs);
                JSArray hubs = new JSArray();
                long end = System.currentTimeMillis() + timeoutMs;
                while (System.currentTimeMillis() < end) {
                    try {
                        byte[] buffer = new byte[2048];
                        DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                        socket.receive(packet);
                        String text = new String(packet.getData(), 0, packet.getLength(), StandardCharsets.UTF_8);
                        JSONObject obj = new JSONObject(text);
                        if (!"mwhe-hub".equals(obj.optString("type"))) continue;
                        JSObject hub = new JSObject();
                        hub.put("address", packet.getAddress().getHostAddress());
                        hub.put("name", obj.optString("name", "MWHE"));
                        hub.put("port", obj.optInt("port", 8788));
                        hubs.put(hub);
                    } catch (java.net.SocketTimeoutException timeout) {
                        break;
                    }
                }
                JSObject result = new JSObject();
                result.put("hubs", hubs);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Could not listen for laptops.");
            } finally {
                if (socket != null) socket.close();
            }
        }).start();
    }
}
