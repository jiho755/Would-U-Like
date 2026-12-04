package com.zihozium.nipicknaepick;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 로컬 플러그인은 super.onCreate 전에 등록해야 한다
        registerPlugin(GallerySaverPlugin.class);
        registerPlugin(PlayBillingPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
