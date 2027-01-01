package dev.moneylog.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import okhttp3.CookieJar;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

@CapacitorPlugin(name = "MoneyLogUpdate")
public class UpdatePlugin extends Plugin {
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
        .cookieJar(CookieJar.NO_COOKIES)
        .followRedirects(false)
        .followSslRedirects(false)
        .readTimeout(195, TimeUnit.SECONDS)
        .callTimeout(240, TimeUnit.SECONDS)
        .build();
    private final AtomicBoolean busy = new AtomicBoolean();
    private volatile File verified;

    @PluginMethod
    public void download(PluginCall call) {
        if (!busy.compareAndSet(false, true)) {
            call.reject("正在下载，请稍后重试。");
            return;
        }
        verified = null;
        new Thread(() -> {
            File file = null;
            try {
                int code = call.getInt("versionCode", 0);
                int size = call.getInt("size", 0);
                String digest = call.getString("sha256", "");
                String origin = call.getString("origin", "");
                URI uri = URI.create(origin);
                if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null ||
                    !origin.equals("https://" + uri.getRawAuthority()) || code <= 0 ||
                    size <= 0 || size > 64 * 1024 * 1024 || !digest.matches("[a-f0-9]{64}")) {
                    throw new SecurityException();
                }
                File dir = new File(getContext().getCacheDir(), "MoneyLogUpdates");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete();
                file = new File(dir, "MoneyLog-" + code + ".apk");
                fetch(origin + "/updates/android/" + code + ".apk", file, size, digest);
                verify(file, code);
                verified = file;
                call.resolve();
            } catch (SecurityException failure) {
                call.reject("安装包校验未通过，请确认更新来源后重试。");
            } catch (Exception failure) {
                call.reject("下载未完成，请检查网络和剩余空间后重试。");
            } finally {
                if (verified == null && file != null) file.delete();
                busy.set(false);
            }
        }, "MoneyLogUpdate").start();
    }

    private static void fetch(String url, File file, int size, String expected) throws Exception {
        Request request = new Request.Builder().url(url).header("Accept-Encoding", "identity").build();
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (Response response = CLIENT.newCall(request).execute()) {
            ResponseBody body = response.body();
            if (response.code() != 200 || body == null) throw new IOException();
            if (body.contentLength() != -1 && body.contentLength() != size) throw new SecurityException();
            try (InputStream in = body.byteStream(); FileOutputStream out = new FileOutputStream(file)) {
                byte[] buffer = new byte[32768];
                int total = 0;
                for (int n; (n = in.read(buffer)) != -1; ) {
                    total += n;
                    if (total > size) throw new SecurityException();
                    sha.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                }
                if (total != size) throw new SecurityException();
            }
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : sha.digest()) hex.append(Integer.toHexString(256 + (b & 255)).substring(1));
        if (!expected.equals(hex.toString())) throw new SecurityException();
    }

    @SuppressWarnings("deprecation")
    private void verify(File file, int code) throws PackageManager.NameNotFoundException {
        PackageManager pm = getContext().getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28
            ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo current = pm.getPackageInfo(getContext().getPackageName(), flags);
        PackageInfo apk = pm.getPackageArchiveInfo(file.getAbsolutePath(), flags);
        if (apk == null || !current.packageName.equals(apk.packageName) || version(apk) != code ||
            code <= version(current)) throw new SecurityException();
        Signature[] trusted = signers(current);
        if (trusted == null || trusted.length == 0 || !Arrays.equals(trusted, signers(apk))) {
            throw new SecurityException();
        }
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT < 28) return info.signatures;
        return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
    }

    @SuppressWarnings("deprecation")
    private static long version(PackageInfo info) {
        return Build.VERSION.SDK_INT < 28 ? info.versionCode : info.getLongVersionCode();
    }

    private boolean allowed() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void install(PluginCall call) {
        if (verified == null) {
            call.reject("安装包已失效，请重新下载。");
            return;
        }
        if (allowed()) {
            openInstaller(call);
            return;
        }
        try {
            Uri id = Uri.parse("package:" + getContext().getPackageName());
            startActivityForResult(call, new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, id), "permissionResult");
        } catch (RuntimeException error) {
            call.reject("请在系统设置中允许 MoneyLog 安装应用。");
        }
    }

    @ActivityCallback
    private void permissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (!allowed()) call.reject("未获得安装授权，请允许 MoneyLog 安装应用后重试。");
        else openInstaller(call);
    }

    private void openInstaller(PluginCall call) {
        File file = verified;
        if (file == null || !file.isFile()) {
            call.reject("安装包已失效，请重新下载。");
            return;
        }
        try {
            String authority = getContext().getPackageName() + ".fileprovider";
            Uri uri = FileProvider.getUriForFile(getContext(), authority, file);
            Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("无法打开系统安装程序，请检查设备设置。");
        }
    }
}
