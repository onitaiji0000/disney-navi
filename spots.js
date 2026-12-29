const ALIAS_RULES = [
  { match: /ファンタスティック・フライト|ソアリン|soarin/i, name: 'ソアリン：ファンタスティック・フライト', kw: 'そありん ふらいと そあ' },
  { match: /フローズンジャーニー|frozen journey/i, name: 'アナとエルサのフローズンジャーニー', kw: 'あなゆき あなとえるさ ふろーずん あな' },
  { match: /ランタンフェスティバル|lantern festival/i, name: 'ラプンツェルのランタンフェスティバル', kw: 'らぷんつぇる らんたん' },
  { match: /ネバーランドアドベンチャー|never land adventure/i, name: 'ピーターパンのネバーランドアドベンチャー', kw: 'ぴーたーぱん ねばーらんど' },
  { match: /ビジー・?バギー|ティンカー・?ベル.*バギー|busy\s*bugg(?:y|ies)/i, name: 'フェアリー・ティンカーベルのビジーバギー', kw: 'てぃんかーべる ばぎー てぃんく ぴくしーほろう' },
  { match: /^(?!.*(ポップコーン|ワゴン|トイレ|ショップ|ストア|レスト|popcorn|wagon|toilet|shop|store|cafe)).*(ピクシー・?ホロウ|pixie\s*hollow)/i, name: 'フェアリー・ティンカーベルのビジーバギー', kw: 'てぃんかーべる ばぎー てぃんく ぴくしーほろう', pri: 4 },

  { match: /タワー・オブ・テラー|tower of terror/i, name: 'タワー・オブ・テラー', kw: 'たわてら tot しりき' },
  { match: /トイ・?ストーリー・?マニア|トイマニ|toy\s*story\s*(?:midway\s*)?mania/i, name: 'トイ・ストーリー・マニア！', kw: 'といまに といすとーりー まにあ' },

  { match: /センター・オブ・ジ・アース|journey to the center/i, name: 'センター・オブ・ジ・アース', kw: 'せんたー かざん' },
  { match: /インディ・ジョーンズ|indiana jones/i, name: 'インディ・ジョーンズ・アドベンチャー', kw: 'いんでぃ くりすたる' },
  { match: /レイジングスピリッツ|raging spirits/i, name: 'レイジングスピリッツ', kw: 'れいじんぐ' },
  { match: /海底2万マイル|20,000 leagues/i, name: '海底2万マイル', kw: 'かいてい にまんまいる' },
  { match: /ニモ.*シーライダー|searider/i, name: 'ニモ＆フレンズ・シーライダー', kw: 'にも しーらいだー' },
  { match: /タートル・トーク|turtle talk/i, name: 'タートル・トーク', kw: 'たーとるとーく くらっしゅ' },
  { match: /アクアトピア|aquatopia/i, name: 'アクアトピア', kw: 'あくあとぴあ' },
  { match: /トランジットスチーマー|steamer line/i, name: 'ディズニーシー・トランジットスチーマーライン', kw: 'ふね すちーまー せん' },
  { match: /エレクトリックレールウェイ|electric railway/i, name: 'ディズニーシー・エレクトリックレールウェイ', kw: 'でんしゃ れーるうぇい' },
  { match: /マジックランプシアター|magic lamp/i, name: 'マジックランプシアター', kw: 'まじっくらんぷ じーにー' },
  { match: /シンドバッド|sindbad/i, name: 'シンドバッド・ストーリーブック・ヴォヤッジ', kw: 'しんどばっど ちゃんどぅ' },
  { match: /ヴェネツィアン・ゴンドラ|venetian gondolas/i, name: 'ヴェネツィアン・ゴンドラ', kw: 'ごんどら' },
  { match: /ビッグバンドビート|ブロードウェイ・ミュージックシアター/i, name: 'ブロードウェイ・ミュージックシアター', kw: 'びっぐばんどびーと bbb しあたー' },
  { match: /ケープコッド・クックオフ|cape cod cook-off/i, name: 'ケープコッド・クックオフ', kw: 'だっふぃー くっくおふ' },
  { match: /ルックアウト・クックアウト|lookout cookout/i, name: 'ルックアウト・クックアウト', kw: 'るっくあうと ぴーたーぱん' },
  { match: /アレンデール・ロイヤルバンケット|arendelle royal/i, name: 'アレンデール・ロイヤルバンケット', kw: 'あれんでーる あなゆき' },
  { match: /スナグリーダックリング|snuggly duckling/i, name: 'スナグリーダックリング', kw: 'すなぐりー らぷんつぇる' },
  { match: /美女と野獣|enchanted tale/i, name: '美女と野獣“魔法のものがたり”', kw: 'びじょとやじゅう びじょ まほう べる' },
  { match: /ベイマックス|happy ride with baymax/i, name: 'ベイマックスのハッピーライド', kw: 'べいまっくす はっぴーらいど' },
  { match: /プーさんのハニーハント|pooh's hunny hunt/i, name: 'プーさんのハニーハント', kw: 'ぷーさん はにはん はにーはんと' },
  { match: /ビッグサンダー|big thunder/i, name: 'ビッグサンダー・マウンテン', kw: 'びっぐさんだー びっくさんだー' },
  { match: /スプラッシュ・マウンテン|splash mountain/i, name: 'スプラッシュ・マウンテン', kw: 'すぷらっしゅ' },
  { match: /ホーンテッドマンション|haunted mansion/i, name: 'ホーンテッドマンション', kw: 'ほーんてっど ほーんてっと ほーまん' },
  { match: /モンスターズ・インク|monsters, inc/i, name: 'モンスターズ・インク“ライド＆ゴーシーク！”', kw: 'もんすたーずいんく らいど' },
  { match: /カリブの海賊|pirates of the caribbean/i, name: 'カリブの海賊', kw: 'かりぶ かいぞく じゃっく' },
  { match: /ジャングルクルーズ|jungle cruise/i, name: 'ジャングルクルーズ', kw: 'じゃんぐるくるーず' },
  { match: /イッツ・ア・スモールワールド|small world/i, name: 'イッツ・ア・スモールワールド', kw: 'すもーるわーるど いっつあ すもわ' },
  { match: /ミッキーの家|mickey's house/i, name: 'ミッキーの家とミート・ミッキー', kw: 'みーとみっきー みっきーのいえ みとみ' },
  { match: /ミニーのスタイルスタジオ|minnie's style/i, name: 'ミニーのスタイルスタジオ', kw: 'みにー すたいるすたじお みにすた' },
  { match: /スター・ツアーズ|star tours/i, name: 'スター・ツアーズ', kw: 'すたーつあーず すたーうぉーず' },
  { match: /ピーターパン空の旅|peter pan's flight/i, name: 'ピーターパン空の旅', kw: 'ぴーたーぱん そらのたび' },
  { match: /ダンボ|dumbo/i, name: '空飛ぶダンボ', kw: 'だんぼ そらとぶだんぼ' },
  { match: /ウエスタンリバー鉄道|western river/i, name: 'ウエスタンリバー鉄道', kw: 'うえすたんりばー てつどう きしゃ' },
  { match: /クラブマウスビート|ショーベース/i, name: 'ショーベース', kw: 'くらぶまうすびーと しょーべーす' },
  { match: /マジカルミュージックワールド|フォレストシアター/i, name: 'ファンタジーランド・フォレストシアター', kw: 'まじかるみゅーじっく ふぉれすとしあたー' },

  // 元の統合トレイルピンは非表示にして、下のCUSTOM_SPOTSの3人で表示
  { match: /グリーティングトレイル|greeting\s*trails?/i, hide: true },
  { match: /サルードス・?アミーゴス|グリーティングドック|saludos\s*amigos|greeting\s*dock/i, name: 'サルードス・アミーゴス！（ダッフィー）', kw: 'だっふぃー さるーどす あみーごす ぐりーてぃんぐどっく ぐり' },
  { match: /ヴィレッジ・?グリーティング|ビレッジ・?グリーティング|village\s*greeting/i, name: 'ヴィレッジ・グリーティングプレイス', kw: 'しぇりーめい ゔぃれっじ びれっじ ぐりーてぃんぐ ぐり' },

  { match: /ベビーセンター|baby center/i, name: 'ベビーセンター', kw: 'べびーせんたー じゅにゅう おむつ みるく おゆ れんじ', forceType: 'baby' },
  { match: /ベビーケアルーム|baby care/i, name: 'ベビーケアルーム', kw: 'べびーけあ じゅにゅう おむつ みるく', forceType: 'baby' }
];

const ANCHOR_BABY_SPOTS = [
  {
    n: 'ベビーセンター（シー）',
    k: 'べびーせんたー じゅにゅう おむつ みるく おゆ れんじ りにゅうしょく まんま しー',
    anchors: [/マンマ・ビスコッティーズ|mamma biscotti/i, /ヴァレンティーナズ|valentina/i],
    fallback: [139.8877, 35.6272]
  },
  {
    n: 'マーメイドラグーン・ベビーケアルーム',
    k: 'べびーけあ べびーせんたー じゅにゅう おむつ まーめいど とりとん きすでがーる しー',
    anchors: [/キス・デ・ガール|kiss de girl/i, /マーメイドトレジャー|mermaid treasure/i, /セバスチャン|calypso/i],
    fallback: [139.8813, 35.6272]
  },
  {
    n: '授乳室（アメフロ）',
    k: 'じゅにゅうしつ べびー あめふろ たわてら たわーおぶてらー しー',
    anchors: [/タワー・オブ・テラー|tower of terror/i],
    snapToNearestToilet: true,
    fallback: [139.8881, 35.6246]
  }
];

// OSMで分断されているスロープ＆橋のつなぎ目を独自補正
const CUSTOM_SLOPES = [
  {
    name: 'マーメイドラグーン・スロープ接続',
    fromAnchor: /under the sea|セバスチャン|ブローフィッシュ|マーメイドラグーン・ベビーケアルーム/i,
    park: 'sea',
    maxDist: 75,
    links: 2
  },
  {
    name: 'ハドソンリバーブリッジ（ケープコッド側）',
    point: [139.88574, 35.62399],
    radius: 16
  },
  {
    name: 'ハドソンリバーブリッジ（アメフロ側）',
    point: [139.88638, 35.62390],
    radius: 16
  }
];

const CUSTOM_SPOTS = [
  {
    n: 'グリーティングトレイル（ミッキー）',
    k: 'みっきー ぐりーてぃんぐ とれいる とれみき ぐり みっきーあんどふれんず',
    t: 'attraction',
    lon: 139.881184,
    lat: 35.625812
  },
  {
    n: 'グリーティングトレイル（ミニー）',
    k: 'みにー ぐりーてぃんぐ とれいる とれみに ぐり みっきーあんどふれんず',
    t: 'attraction',
    lon: 139.881105,
    lat: 35.625748
  },
  {
    n: 'グリーティングトレイル（ドナルド）',
    k: 'どなるど ぐりーてぃんぐ とれいる とれどな ぐり みっきーあんどふれんず',
    t: 'attraction',
    lon: 139.881201,
    lat: 35.625684
  }
];
