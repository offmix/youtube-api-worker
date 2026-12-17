import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectItems, parsePlayer, parseComments } from '../src/innertube.js';

test('videoRendererを正規化する', () => {
  const items = collectItems({
    contents: [{
      videoRenderer: {
        videoId: 'abcdefghijk',
        title: { runs: [{ text: 'テスト動画' }] },
        thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/x.jpg', width: 360, height: 202 }] },
        ownerText: {
          runs: [{
            text: 'テストch',
            navigationEndpoint: { browseEndpoint: { browseId: 'UCxxxx' } },
          }],
        },
        lengthText: { simpleText: '3:21' },
        viewCountText: { simpleText: '1万 回視聴' },
        publishedTimeText: { simpleText: '2 日前' },
      },
    }],
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'テスト動画');
  assert.equal(items[0].author.id, 'UCxxxx');
  assert.equal(items[0].duration_seconds, 201);
});

test('lockupViewModelを正規化し重複を除く', () => {
  const lockup = {
    lockupViewModel: {
      contentId: 'abcdefghijk',
      contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
      contentImage: {
        thumbnailViewModel: {
          image: { sources: [{ url: 'https://i.ytimg.com/x.jpg', width: 168, height: 94 }] },
          overlays: [{
            thumbnailBottomOverlayViewModel: {
              badges: [{ thumbnailBadgeViewModel: { text: '5:31' } }],
            },
          }],
        },
      },
      metadata: {
        lockupMetadataViewModel: {
          title: { content: '関連動画' },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [
                { metadataParts: [{ text: { content: '投稿者' } }] },
                { metadataParts: [
                  { text: { content: '670万' }, accessibilityLabel: '670万回視聴' },
                  { text: { content: '6 年前' } },
                ] },
              ],
            },
          },
        },
      },
    },
  };
  const items = collectItems([lockup, lockup]);
  assert.equal(items.length, 1);
  assert.equal(items[0].view_count, '670万回視聴');
  assert.equal(items[0].duration_seconds, 331);
});

test('playerレスポンスから情報とストリームを取る', () => {
  const info = parsePlayer({
    playabilityStatus: { status: 'OK' },
    videoDetails: {
      videoId: 'abcdefghijk', title: '動画', lengthSeconds: '19',
      viewCount: '100', channelId: 'UCxxxx', author: '投稿者',
      thumbnail: { thumbnails: [] },
    },
    streamingData: {
      adaptiveFormats: [{
        itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"',
        bitrate: 128000, audioQuality: 'AUDIO_QUALITY_MEDIUM',
        url: 'https://example.com/audio',
      }, {
        itag: 137, mimeType: 'video/mp4; codecs="avc1.640028"',
        width: 1920, height: 1080, qualityLabel: '1080p',
        signatureCipher: 's=xxx',
      }],
    },
  });
  assert.equal(info.duration_seconds, 19);
  assert.equal(info.streams.adaptive_formats[0].has_audio, true);
  assert.equal(info.streams.adaptive_formats[0].url, 'https://example.com/audio');
  // 復号が必要な形式はURLなし
  assert.equal(info.streams.adaptive_formats[1].url, null);
});

test('コメントentityを本文に展開する', () => {
  const data = {
    onResponseReceivedEndpoints: [{
      appendContinuationItemsAction: {
        continuationItems: [{
          commentThreadRenderer: {
            commentViewModel: { commentViewModel: { commentId: 'Ugxx', pinnedText: '固定' } },
          },
        }],
      },
    }],
    frameworkUpdates: {
      entityBatchUpdate: {
        mutations: [{
          payload: {
            commentEntityPayload: {
              properties: {
                commentId: 'Ugxx',
                content: { content: 'コメント本文' },
                publishedTime: '6 年前',
              },
              author: { channelId: 'UCxxxx', displayName: '@tester', isVerified: true },
              toolbar: { likeCountNotliked: '489万', replyCount: '985' },
            },
          },
        }],
      },
    },
  };
  const { comments } = parseComments(data);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].text, 'コメント本文');
  assert.equal(comments[0].is_pinned, true);
  assert.equal(comments[0].like_count, '489万');
});
