package com.zihozium.nipicknaepick;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * PNG 를 기기 갤러리(사진 앱)에 저장한다.
 * - API 29+: MediaStore (권한 필요 없음), Pictures/니픽내픽
 * - API 28 이하: WRITE_EXTERNAL_STORAGE 런타임 권한 → Pictures/니픽내픽 에 파일로 쓰고 미디어 스캔
 */
@CapacitorPlugin(
    name = "GallerySaver",
    permissions = {
        @Permission(strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }, alias = GallerySaverPlugin.STORAGE)
    }
)
public class GallerySaverPlugin extends Plugin {

    static final String STORAGE = "storage";
    private static final String DEFAULT_ALBUM = "니픽내픽";

    @PluginMethod
    public void saveImage(PluginCall call) {
        String base64 = call.getString("base64");
        if (base64 == null || base64.isEmpty()) {
            call.reject("저장할 이미지가 없어요");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState(STORAGE) != PermissionState.GRANTED) {
            requestPermissionForAlias(STORAGE, call, "storagePermissionCallback");
            return;
        }
        doSave(call);
    }

    @PermissionCallback
    private void storagePermissionCallback(PluginCall call) {
        if (getPermissionState(STORAGE) == PermissionState.GRANTED) {
            doSave(call);
        } else {
            call.reject("저장 권한이 필요해요. 설정에서 저장공간 권한을 허용해 주세요");
        }
    }

    private void doSave(PluginCall call) {
        try {
            byte[] bytes = Base64.decode(call.getString("base64"), Base64.DEFAULT);
            if (bytes.length == 0) {
                call.reject("이미지 데이터가 비어 있어요");
                return;
            }
            String fileName = sanitizeFileName(call.getString("fileName"));
            String album = sanitizeAlbum(call.getString("album"));
            Uri uri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? saveWithMediaStore(bytes, fileName, album)
                : saveLegacy(bytes, fileName, album);
            JSObject ret = new JSObject();
            ret.put("uri", uri.toString());
            call.resolve(ret);
        } catch (Exception e) {
            String reason = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            call.reject("갤러리에 저장하지 못했어요: " + reason, e);
        }
    }

    private Uri saveWithMediaStore(byte[] bytes, String fileName, String album) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, fileName);
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
        values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/" + album);
        values.put(MediaStore.Images.Media.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("MediaStore 항목을 만들 수 없어요");
        try {
            OutputStream out = resolver.openOutputStream(uri);
            if (out == null) throw new IOException("파일을 열 수 없어요");
            try {
                out.write(bytes);
                out.flush();
            } finally {
                out.close();
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.Images.Media.IS_PENDING, 0);
            resolver.update(uri, done, null, null);
            return uri;
        } catch (IOException | RuntimeException e) {
            // 반쯤 쓰인 항목이 갤러리에 남지 않게 지운다
            try { resolver.delete(uri, null, null); } catch (Exception ignored) { }
            throw e;
        }
    }

    @SuppressWarnings("deprecation")
    private Uri saveLegacy(byte[] bytes, String fileName, String album) throws IOException {
        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), album);
        if (!dir.exists() && !dir.mkdirs() && !dir.exists()) {
            throw new IOException("앨범 폴더를 만들 수 없어요");
        }
        File file = new File(dir, fileName);
        if (file.exists()) {
            String base = fileName.substring(0, fileName.length() - 4);
            file = new File(dir, base + "-" + System.currentTimeMillis() + ".png");
        }
        FileOutputStream out = new FileOutputStream(file);
        try {
            out.write(bytes);
            out.flush();
        } finally {
            out.close();
        }
        MediaScannerConnection.scanFile(getContext(), new String[] { file.getAbsolutePath() }, new String[] { "image/png" }, null);
        return Uri.fromFile(file);
    }

    private static String sanitizeFileName(String name) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        if (n.isEmpty()) n = "nipick-result-" + System.currentTimeMillis();
        if (!n.toLowerCase().endsWith(".png")) n = n + ".png";
        return n;
    }

    private static String sanitizeAlbum(String album) {
        String a = album == null ? "" : album.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        return a.isEmpty() ? DEFAULT_ALBUM : a;
    }
}
