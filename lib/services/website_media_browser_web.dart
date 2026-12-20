// ignore_for_file: avoid_web_libraries_in_flutter, deprecated_member_use
import 'dart:async';
import 'dart:html' as html;

Future<List<({String name, String data})>> pickWebsiteImages(int limit) async {
  final input = html.FileUploadInputElement()
    ..accept = 'image/jpeg,image/png,image/webp'
    ..multiple = limit > 1;
  final selected = Completer<List<html.File>>();
  input.addEventListener('change', (_) {
    if (!selected.isCompleted) {
      final files = input.files;
      selected.complete(files == null ? [] : files.toList());
    }
  });
  input.addEventListener('cancel', (_) {
    if (!selected.isCompleted) selected.complete([]);
  });
  input.click();
  final files = await selected.future;
  if (files.length > limit) {
    throw FormatException('Choose at most $limit images.');
  }
  final result = <({String name, String data})>[];
  for (final file in files) {
    if (file.size > 12 * 1024 * 1024 ||
        !['image/jpeg', 'image/png', 'image/webp'].contains(file.type)) {
      throw const FormatException(
          'Choose JPEG, PNG or WebP images under 12 MB each.');
    }
    final url = html.Url.createObjectUrlFromBlob(file);
    final image = html.ImageElement();
    final loaded = Completer<void>();
    final load = image.onLoad.listen((_) {
      if (!loaded.isCompleted) loaded.complete();
    });
    final error = image.onError.listen((_) {
      if (!loaded.isCompleted) {
        loaded.completeError(const FormatException('Could not read an image.'));
      }
    });
    try {
      image.src = url;
      await loaded.future.timeout(const Duration(seconds: 15));
      final width = image.naturalWidth, height = image.naturalHeight;
      if (width <= 0 || height <= 0 || width * height > 24000000) {
        throw const FormatException(
            'Choose an image smaller than 24 megapixels.');
      }
      final scale = (1920 / (width > height ? width : height)).clamp(0.0, 1.0);
      final w = (width * scale).round().clamp(1, 1920).toInt();
      final h = (height * scale).round().clamp(1, 1920).toInt();
      final canvas = html.CanvasElement(width: w, height: h);
      canvas.context2D.drawImageScaled(image, 0, 0, w, h);
      String data = canvas.toDataUrl('image/webp', 0.88);
      if (data.length > 650000) data = canvas.toDataUrl('image/webp', 0.76);
      while (
          data.length > 650000 && canvas.width! > 320 && canvas.height! > 320) {
        final nextWidth = (canvas.width! * 0.8).round();
        final nextHeight = (canvas.height! * 0.8).round();
        canvas.width = nextWidth;
        canvas.height = nextHeight;
        canvas.context2D.drawImageScaled(image, 0, 0, nextWidth, nextHeight);
        data = canvas.toDataUrl('image/webp', 0.76);
      }
      if (data.length > 650000 || !data.startsWith('data:image/webp;base64,')) {
        throw const FormatException(
            'An image is too large to optimize. Choose a smaller copy.');
      }
      result.add((name: file.name, data: data));
      canvas.width = 1;
      canvas.height = 1;
    } finally {
      await load.cancel();
      await error.cancel();
      html.Url.revokeObjectUrl(url);
    }
  }
  return result;
}

Future<(int, String)> requestWebsiteMedia(
  String url,
  String method,
  String token,
  String? body,
) {
  final done = Completer<(int, String)>();
  final request = html.HttpRequest();
  request.open(method, url);
  request.timeout = 180000;
  request.setRequestHeader('Authorization', 'Bearer $token');
  if (body != null) {
    request.setRequestHeader('Content-Type', 'application/json');
  }
  request.onLoad.first.then((_) {
    if (!done.isCompleted) {
      done.complete((request.status ?? 0, request.responseText ?? ''));
    }
  });
  void failed(html.ProgressEvent _) {
    if (!done.isCompleted) {
      done.completeError(StateError(
          'Could not reach the publishing service. Refresh the list before retrying.'));
    }
  }

  request.onError.first.then(failed);
  request.onTimeout.first.then(failed);
  request.send(body);
  return done.future;
}
