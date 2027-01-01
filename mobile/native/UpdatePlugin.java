package dev.moneylog.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.net.URI;
import java.net.UnknownHostException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;

import javax.net.ssl.SSLException;

import okhttp3.Call;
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
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .callTimeout(15, TimeUnit.MINUTES)
        .build();
    private Call active;
    private int activeVersion;
    private boolean cancelled;
    private volatile File verified;

    @PluginMethod
    public void installInfo(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            call.resolve(new JSObject().put("upgraded", info.lastUpdateTime > info.firstInstallTime));
        } catch (PackageManager.NameNotFoundException error) {
            call.reject("无法读取当前安装信息。");
        }
    }

    @PluginMethod
    public synchronized void cancelDownload(PluginCall call) {
        if (active != null && activeVersion == call.getInt("versionCode", 0)) {
            // OkHttp also cancels a call on timeout. Only explicit cancellation is silent.
            cancelled = true;
            active.cancel();
        }
        call.resolve();
    }

    @PluginMethod
    public synchronized void download(PluginCall call) {
        if (active != null) {
            call.reject("正在下载，请稍后重试。", "BUSY");
            return;
        }
        int code = call.getInt("versionCode", 0);
        int size = call.getInt("size", 0);
        String digest = call.getString("sha256", "");
        String origin = call.getString("origin", "");
        Call transfer;
        try {
            URI uri = URI.create(origin);
            if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null ||
                !origin.equals("https://" + uri.getRawAuthority()) || code <= 0 ||
                size <= 0 || size > 64 * 1024 * 1024 || !digest.matches("[a-f0-9]{64}")) {
                throw new IllegalArgumentException();
            }
            Request request = new Request.Builder().url(origin + "/updates/android/" + code + ".apk")
                .header("Accept-Encoding", "identity").build();
            transfer = CLIENT.newCall(request);
        } catch (IllegalArgumentException invalid) {
            call.reject("更新信息无效，请重新检查更新。", "VERIFY_FAILED");
            return;
        }
        active = transfer;
        activeVersion = code;
        cancelled = false;
        verified = null;
        new Thread(() -> {
            File file = null;
            DownloadFailure error = null;
            try {
                progress(code, 0, size, "connecting");
                File dir = new File(getContext().getCacheDir(), "MoneyLogUpdates");
                if (!dir.isDirectory() && !dir.mkdirs()) throw storageFailure();
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete();
                if (dir.getUsableSpace() < size) throw storageFailure();
                file = new File(dir, "MoneyLog-" + code + ".apk");
                fetch(transfer, code, file, size, digest);
                verify(file, code);
            } catch (DownloadFailure failure) {
                error = failure;
            } catch (IOException failure) {
                error = networkFailure(failure);
            } catch (SecurityException | PackageManager.NameNotFoundException failure) {
                error = new DownloadFailure("VERIFY_FAILED", "安装包校验未通过，请确认更新来源后重试。");
            } catch (Exception failure) {
                error = new DownloadFailure("DOWNLOAD_FAILED", "无法处理安装包，请重新检查更新。");
            }
            synchronized (UpdatePlugin.this) {
                if (cancelled) error = new DownloadFailure("CANCELLED", "已取消下载。");
                active = null;
                if (error == null) {
                    verified = file;
                    call.resolve();
                } else {
                    if (file != null) file.delete();
                    call.reject(error.getMessage(), error.code);
                }
            }
        }, "MoneyLogUpdate").start();
    }

    private static final class DownloadFailure extends Exception {
        final String code;

        DownloadFailure(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    private static DownloadFailure storageFailure() {
        return new DownloadFailure("STORAGE", "无法保存安装包，请检查手机剩余空间后重试。");
    }

    private static DownloadFailure networkFailure(IOException failure) {
        if (failure instanceof InterruptedIOException)
            return new DownloadFailure("TIMEOUT", "下载超时，请切换网络或稍后重试。");
        if (failure instanceof UnknownHostException)
            return new DownloadFailure("DNS", "无法解析更新服务器地址，请检查网络和服务器域名。");
        if (failure instanceof SSLException)
            return new DownloadFailure("TLS", "无法建立安全连接，请检查手机时间及服务器证书。");
        return new DownloadFailure("NETWORK", "连接更新服务器失败或下载中断，请检查网络后重试。");
    }

    private void progress(int code, int received, int total, String phase) {
        notifyListeners("downloadProgress", new JSObject().put("versionCode", code)
            .put("received", received).put("total", total).put("phase", phase));
    }

    private void fetch(Call transfer, int code, File file, int size, String expected) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (Response response = transfer.execute()) {
            ResponseBody body = response.body();
            if (response.code() == 404 || response.code() == 410)
                throw new DownloadFailure("STALE", "此版本已下架，请重新检查更新。");
            if (response.code() != 200 || body == null)
                throw new DownloadFailure("HTTP", "服务器暂时无法提供安装包（HTTP " + response.code() + "），请稍后重试。");
            if (body.contentLength() != -1 && body.contentLength() != size) throw new SecurityException();
            InputStream in = body.byteStream();
            try (FileOutputStream out = new FileOutputStream(file)) {
                byte[] buffer = new byte[32768];
                int total = 0;
                long nextEvent = 0;
                while (true) {
                    int n;
                    try {
                        n = in.read(buffer);
                    } catch (IOException failure) {
                        throw networkFailure(failure);
                    }
                    if (n == -1) break;
                    total += n;
                    if (total > size) throw new SecurityException();
                    sha.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                    long now = SystemClock.elapsedRealtime();
                    if (now >= nextEvent || total == size) {
                        progress(code, total, size, "downloading");
                        nextEvent = now + 150;
                    }
                }
                if (total != size)
                    throw new DownloadFailure("NETWORK", "下载中断，安装包不完整，请检查网络后重试。");
            } catch (IOException failure) {
                throw storageFailure();
            }
        }
        progress(code, size, size, "verifying");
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
            call.reject("安装包已失效，请重新下载。", "EXPIRED");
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
            call.reject("安装包已失效，请重新下载。", "EXPIRED");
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
