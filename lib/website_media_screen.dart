import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import 'services/website_media_browser_stub.dart'
    if (dart.library.html) 'services/website_media_browser_web.dart';

class WebsiteMediaScreen extends StatefulWidget {
  const WebsiteMediaScreen({super.key});

  @override
  State<WebsiteMediaScreen> createState() => _WebsiteMediaScreenState();
}

class _WebsiteMediaScreenState extends State<WebsiteMediaScreen> {
  static const endpoint = String.fromEnvironment('WEBSITE_MEDIA_API_URL');
  static const stagedUploads =
      bool.fromEnvironment('WEBSITE_MEDIA_STAGED_UPLOADS');
  static const maxOffers = 15;
  final _drafts = <({String name, String data})>[];
  final _descriptions = <String>[];
  String _section = 'offers';
  String? _error;
  String? _status;
  bool _busy = false;
  List<Map<String, dynamic>> _items = [];
  List<Map<String, dynamic>>? _liveItems;
  bool _loaded = false;
  bool _verificationNeeded = false;
  final _previews = <String, Future<Uint8List>>{};
  Timer? _poll;

  List<Map<String, dynamic>> get _current =>
      _items.where((item) => item['section'] == _section).toList();
  int get _available => _section == 'offers'
      ? (maxOffers - _current.length).clamp(0, maxOffers).toInt()
      : 1;

  bool get _configured {
    final uri = Uri.tryParse(endpoint);
    return uri != null &&
        uri.scheme == 'https' &&
        uri.host.isNotEmpty &&
        uri.userInfo.isEmpty &&
        !uri.hasQuery &&
        !uri.hasFragment;
  }

  @override
  void initState() {
    super.initState();
    if (_configured) _refresh();
  }

  @override
  void dispose() {
    _poll?.cancel();
    _drafts.clear();
    _descriptions.clear();
    super.dispose();
  }

  Future<Map<String, dynamic>> _request(String method,
      [Map<String, dynamic>? body, String? preview]) async {
    final token = await FirebaseAuth.instance.currentUser?.getIdToken();
    if (token == null) throw StateError('Sign in as an authorized admin.');
    final base = endpoint.replaceFirst(RegExp(r'/+$'), '');
    final (status, response) = await requestWebsiteMedia(
      '$base/media${preview == null ? '' : '?preview=$preview'}',
      method,
      token,
      body == null ? null : jsonEncode(body),
    );
    if (response.length > 1024 * 1024) {
      throw StateError('Invalid publishing service response.');
    }
    final map = jsonDecode(response) as Map<String, dynamic>;
    if (status < 200 || status >= 300) {
      throw StateError(
          map['error'] as String? ?? 'The publishing request failed.');
    }
    return map;
  }

  Future<Uint8List> _preview(String id) => _previews.putIfAbsent(id, () async {
        final response = await _request('GET', null, id);
        final image = response['image'];
        if (image is! String ||
            image.length > 960000 ||
            !RegExp(r'^data:image/(webp|png|jpeg);base64,').hasMatch(image)) {
          throw StateError('Image preview unavailable.');
        }
        return base64Decode(image.substring(image.indexOf(',') + 1));
      });

  List<Map<String, dynamic>> _validateItems(dynamic value) {
    if (value is! List || value.length > 200) {
      throw StateError('Invalid image list.');
    }
    final result = <Map<String, dynamic>>[];
    for (final item in value) {
      if (item is! Map<String, dynamic> ||
          item['id'] is! String ||
          !RegExp(r'^[0-9a-f]{32}$').hasMatch(item['id'] as String) ||
          !const ['offers', 'gallery'].contains(item['section']) ||
          !const ['jpg', 'png', 'webp'].contains(item['ext']) ||
          item['alt'] is! String ||
          item['caption'] is! String) {
        throw StateError('Invalid image list.');
      }
      result.add(item);
    }
    return result;
  }

  void _loadItems(Map<String, dynamic> response) {
    final items = _validateItems(response['items']);
    final live = response['liveItems'] == null
        ? null
        : _validateItems(response['liveItems']);
    _items = items;
    final ids = items.map((item) => item['id']).toSet();
    _previews.removeWhere((id, _) => !ids.contains(id));
    _liveItems = live;
    _loaded = true;
  }

  void _watchDeployment() {
    _poll?.cancel();
    var remaining = 12;
    _poll = Timer.periodic(const Duration(seconds: 15), (timer) {
      if (!mounted || remaining-- <= 0) {
        timer.cancel();
      } else if (!_busy) {
        _refresh();
      }
    });
  }

  Future<void> _run(Future<void> Function() work) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
      _status = null;
    });
    try {
      await work();
    } catch (error) {
      if (mounted) {
        setState(() {
          _error = error is StateError
              ? error.message.toString()
              : error is FormatException
                  ? error.message
                  : 'The request could not be completed. Refresh before retrying.';
          if (_error!.contains('Verify your owner email')) {
            _verificationNeeded = true;
          }
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _refresh() => _run(() async {
        _previews.clear();
        // Firebase may have verified the email since this session's token
        // was issued. Reload the account and mint a fresh token before
        // asking the publisher to inspect its email_verified claim.
        final user = FirebaseAuth.instance.currentUser;
        if (user == null) throw StateError('Sign in as an authorized admin.');
        await user.reload();
        final refreshed = FirebaseAuth.instance.currentUser;
        if (refreshed == null || refreshed.uid != user.uid) {
          throw StateError('Sign in again as an authorized admin.');
        }
        await refreshed.getIdToken(true);
        final result = await _request('GET');
        if (mounted) {
          setState(() {
            _loadItems(result);
            _verificationNeeded = false;
          });
        }
      });

  Future<void> _sendVerification() => _run(() async {
        final user = FirebaseAuth.instance.currentUser;
        if (user?.email == null) {
          throw StateError('Sign in with your owner email first.');
        }
        try {
          await user!.sendEmailVerification();
        } on FirebaseAuthException catch (error) {
          throw StateError(error.code == 'too-many-requests'
              ? 'Please wait before requesting another verification email.'
              : 'Could not send the verification email. Sign in again and retry.');
        }
        if (mounted) {
          setState(() => _status =
              'Verification email sent. Open its link, then select Check verification.');
        }
      });

  Future<void> _checkVerification() => _run(() async {
        final user = FirebaseAuth.instance.currentUser;
        if (user == null) throw StateError('Sign in again first.');
        await user.reload();
        final refreshed = FirebaseAuth.instance.currentUser;
        if (refreshed == null || !refreshed.emailVerified) {
          throw StateError(
              'Email is not verified yet. Open the link in your inbox first.');
        }
        await refreshed.getIdToken(true);
        final result = await _request('GET');
        if (mounted) {
          setState(() {
            _loadItems(result);
            _verificationNeeded = false;
            _status = 'Email verified. Publisher access confirmed.';
          });
        }
      });

  Future<void> _pick() => _run(() async {
        final data = await pickWebsiteImages(_available);
        if (mounted && data.isNotEmpty) {
          setState(() {
            _drafts
              ..clear()
              ..addAll(data);
            _descriptions
              ..clear()
              ..addAll(List.generate(
                  data.length,
                  (i) =>
                      '${_section == 'offers' ? 'Offer' : 'Gallery'} image ${i + 1}'));
          });
        }
      });

  Future<void> _publish() => _run(() async {
        if (_drafts.isEmpty ||
            _drafts.length > _available ||
            _descriptions.any((value) => value.trim().isEmpty)) {
          throw StateError('Choose images and enter their descriptions.');
        }
        final Map<String, dynamic> result;
        if (stagedUploads) {
          final receipts = <String>[];
          for (var i = 0; i < _drafts.length; i++) {
            final staged = await _request('POST', {
              'section': _section,
              'stage': true,
              'image': _drafts[i].data,
              'caption': '',
              'alt': _descriptions[i].trim(),
            });
            final receipt = staged['receipt'];
            if (receipt is! String || receipt.isEmpty) {
              throw StateError('Invalid upload confirmation.');
            }
            receipts.add(receipt);
          }
          result = await _request('POST', {
            'section': _section,
            'receipts': receipts,
          });
        } else {
          result = await _request('POST', {
            'section': _section,
            'images': [
              for (var i = 0; i < _drafts.length; i++)
                {
                  'image': _drafts[i].data,
                  'caption': '',
                  'alt': _descriptions[i].trim()
                },
            ],
          });
        }
        if (!mounted) return;
        setState(() {
          _loadItems(result);
          _drafts.clear();
          _descriptions.clear();
          _status =
              'Saved to GitHub. The website will update after GitHub Pages deploys.';
        });
        _watchDeployment();
      });

  Future<void> _remove(Map<String, dynamic>? item, {bool all = false}) async {
    final ids = _current.map((image) => image['id'] as String).toList();
    final name = all
        ? '${ids.length} offers'
        : (item!['caption'] as String).isNotEmpty
            ? item['caption']
            : item['alt'];
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(all ? 'Delete all offers?' : 'Remove website image?'),
        content: Text(
            '“$name” will be removed from the website after the next deployment. It may remain in Git history.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(dialogContext, false),
              child: const Text('Cancel')),
          FilledButton(
              onPressed: () => Navigator.pop(dialogContext, true),
              child: Text(all ? 'Delete all offers' : 'Remove')),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await _run(() async {
      final result = await _request(
          'DELETE',
          all
              ? {'section': 'offers', 'all': true, 'expectedIds': ids}
              : {'id': item!['id'], 'section': item['section']});
      if (!mounted) return;
      setState(() {
        _loadItems(result);
        _status =
            'Removed from the repository. The live site updates after GitHub Pages deploys.';
      });
      _watchDeployment();
    });
  }

  @override
  Widget build(BuildContext context) {
    final live = (_liveItems ?? [])
        .where((item) => item['section'] == _section)
        .toList();
    final liveIds = live.map((item) => item['id']).toSet();
    final repoIds = _current.map((item) => item['id']).toSet();
    final visible = [
      ...live,
      ..._current.where((item) => !liveIds.contains(item['id']))
    ];
    final theme = Theme.of(context);
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1050),
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text('Website Media', style: theme.textTheme.headlineMedium),
            const Text(
                'Publish photos to Offers or Gallery on the public SSH website.'),
            const SizedBox(height: 18),
            Wrap(spacing: 10, runSpacing: 8, children: [
              for (final section in const ['offers', 'gallery'])
                ChoiceChip(
                  label: Text(section == 'offers' ? 'Offers' : 'Gallery'),
                  selected: _section == section,
                  onSelected: _busy
                      ? null
                      : (_) => setState(() {
                            _section = section;
                            _drafts.clear();
                            _descriptions.clear();
                          }),
                ),
              OutlinedButton.icon(
                onPressed: _configured && !_busy ? _refresh : null,
                icon: const Icon(Icons.refresh),
                label: const Text('Refresh'),
              ),
            ]),
            const SizedBox(height: 12),
            if (!_configured)
              const Card(
                  child: Padding(
                      padding: EdgeInsets.all(16),
                      child: Text(
                          'Publishing is not connected. Configure the Website Media service URL in the web build.'))),
            if (_busy) const LinearProgressIndicator(),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Semantics(
                  liveRegion: true,
                  child: Text(
                    _error!.contains(
                            'Sign in again with an authorized publisher')
                        ? 'Publisher access could not be verified. Sign out and sign in with the authorized owner account, then refresh. If this persists, check the publisher service configuration.'
                        : _error!,
                    style: TextStyle(color: theme.colorScheme.error),
                  ),
                ),
              ),
            if (_status != null)
              Semantics(liveRegion: true, child: Text(_status!)),
            if (_verificationNeeded)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                        'Signed-in email: ${FirebaseAuth.instance.currentUser?.email ?? 'Not available'}'),
                    SelectableText(
                        'Firebase UID: ${FirebaseAuth.instance.currentUser?.uid ?? 'Not available'}'),
                    const Text(
                        'Verify this email, then check verification. Refresh also updates the sign-in token.'),
                    Wrap(spacing: 10, runSpacing: 8, children: [
                      OutlinedButton.icon(
                        onPressed: _busy ? null : _sendVerification,
                        icon: const Icon(Icons.mark_email_read_outlined),
                        label: const Text('Send verification email'),
                      ),
                      OutlinedButton(
                        onPressed: _busy ? null : _checkVerification,
                        child: const Text('Check verification'),
                      ),
                    ]),
                  ],
                ),
              ),
            Card(
                child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                            _section == 'offers'
                                ? 'Add an offer image'
                                : 'Add a gallery photo',
                            style: theme.textTheme.titleLarge),
                        Text(_section == 'offers'
                            ? '${_current.length} / $maxOffers active offers • Select up to 15 at once'
                            : 'Choose one gallery photo'),
                        const Text(
                            'JPEG, PNG or WebP • optimized automatically'),
                        const SizedBox(height: 10),
                        OutlinedButton.icon(
                            onPressed: !_busy &&
                                    _configured &&
                                    _loaded &&
                                    _available > 0
                                ? _pick
                                : null,
                            icon:
                                const Icon(Icons.add_photo_alternate_outlined),
                            label: Text(_section == 'offers'
                                ? 'Choose offer images'
                                : 'Choose image')),
                        if (_drafts.isNotEmpty)
                          TextButton(
                            onPressed: _busy
                                ? null
                                : () => setState(() {
                                      _drafts.clear();
                                      _descriptions.clear();
                                    }),
                            child: const Text('Clear selection'),
                          ),
                        for (var i = 0; i < _drafts.length; i++)
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 8),
                            child: Row(children: [
                              Image.memory(
                                  base64Decode(_drafts[i].data.split(',').last),
                                  width: 80,
                                  height: 80,
                                  fit: BoxFit.contain,
                                  errorBuilder: (_, __, ___) =>
                                      const Icon(Icons.image_outlined)),
                              const SizedBox(width: 12),
                              Expanded(
                                  child: TextFormField(
                                      key: ObjectKey(_drafts[i]),
                                      initialValue: _descriptions[i],
                                      enabled: !_busy,
                                      maxLength: 160,
                                      onChanged: (value) =>
                                          _descriptions[i] = value,
                                      decoration: const InputDecoration(
                                          labelText: 'Image description'))),
                            ]),
                          ),
                        const SizedBox(height: 12),
                        FilledButton(
                            onPressed: _configured &&
                                    _loaded &&
                                    !_busy &&
                                    _drafts.isNotEmpty
                                ? _publish
                                : null,
                            child: const Text('Publish to website')),
                      ],
                    ))),
            const SizedBox(height: 16),
            Text('Website images', style: theme.textTheme.titleLarge),
            Text(_liveItems == null
                ? 'Live deployment status not yet verified.'
                : '${live.length} live on the public website.'),
            const SizedBox(height: 10),
            if (_section == 'offers')
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  onPressed:
                      !_busy && _configured && _loaded && _current.isNotEmpty
                          ? () => _remove(null, all: true)
                          : null,
                  icon: const Icon(Icons.delete_sweep_outlined),
                  label: const Text('Delete all offers'),
                ),
              ),
            const SizedBox(height: 12),
            if (visible.isEmpty)
              Text(_configured
                  ? 'No images loaded for this section.'
                  : 'Connect publishing to load website images.'),
            GridView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                  maxCrossAxisExtent: 280,
                  mainAxisExtent: 255,
                  crossAxisSpacing: 12,
                  mainAxisSpacing: 12),
              itemCount: visible.length,
              itemBuilder: (context, index) {
                final item = visible[index];
                final isLive = liveIds.contains(item['id']);
                final inRepo = repoIds.contains(item['id']);
                final url =
                    'https://selvansteelhouse.in/images/${item['section']}/${item['id']}.${item['ext']}';
                return Card(
                    clipBehavior: Clip.antiAlias,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Expanded(
                            child: isLive
                                ? Image.network(url,
                                    webHtmlElementStrategy:
                                        WebHtmlElementStrategy.prefer,
                                    fit: BoxFit.contain,
                                    errorBuilder: (_, __, ___) => const Icon(
                                        Icons.image_not_supported_outlined))
                                : inRepo
                                    ? FutureBuilder<Uint8List>(
                                        future: _preview(item['id'] as String),
                                        builder: (context, snapshot) {
                                          if (snapshot.hasData) {
                                            return Image.memory(snapshot.data!,
                                                fit: BoxFit.contain);
                                          }
                                          if (!snapshot.hasError) {
                                            return const Center(
                                                child:
                                                    CircularProgressIndicator());
                                          }
                                          return const Center(
                                              child:
                                                  Text('Preview unavailable'));
                                        },
                                      )
                                    : const Center(
                                        child: Column(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            Icon(Icons.cloud_sync_outlined,
                                                size: 32),
                                            SizedBox(height: 6),
                                            Text('Preview not available'),
                                          ],
                                        ),
                                      )),
                        Padding(
                            padding: const EdgeInsets.all(12),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                    item['caption'] == ''
                                        ? item['alt'] as String
                                        : item['caption'] as String,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis),
                                Text(
                                    _liveItems == null
                                        ? 'Deployment unverified'
                                        : isLive && inRepo
                                            ? 'Live on website'
                                            : isLive
                                                ? 'Removal pending'
                                                : 'Publishing pending',
                                    style: theme.textTheme.labelMedium),
                                OutlinedButton.icon(
                                    onPressed: !_busy && inRepo
                                        ? () => _remove(item)
                                        : null,
                                    icon: const Icon(Icons.delete_outline),
                                    label: const Text('Delete')),
                              ],
                            )),
                      ],
                    ));
              },
            ),
          ],
        ),
      ),
    );
  }
}
