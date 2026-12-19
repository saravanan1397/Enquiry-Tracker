Future<List<({String name, String data})>> pickWebsiteImages(int limit) async =>
    [];

Future<(int, String)> requestWebsiteMedia(
  String url,
  String method,
  String token,
  String? body,
) async =>
    throw UnsupportedError('Website Media is available in the web admin.');
