# Home Assistant Core: Conversation API の 1 発話トレース (読み取りのみのソース調査)

## 0. 調査対象 (固定バージョン)

| 項目 | 値 |
|---|---|
| repo | github.com/home-assistant/core |
| commit (HEAD of `dev`, clone 時点) | `8f3cfb1422b40147139baffdb5ae41db6d036ac8` (2026-12-11 commit, `const.py` は `2027.1.0.dev0`) |
| 最新リリースタグ (`git ls-remote --tags`) | `2026.12.2` → `9bb855bb1b7c3ac0427c71e3f6a77af9b6a27dcd` (軽量タグ)。**本調査は dev HEAD を読んでおり、2026.12.2 とは差分があり得る** |
| hassil (conversation `manifest.json` / `package_constraints.txt` の両方で `hassil==3.13.1`) | github.com/OHF-Voice/hassil tag `v3.13.1` → commit `413bb63aaa7ccb5700ef1015b279c21df6a02050` (annotated tag object `99ad9420…`) |
| home-assistant-intents | `home-assistant-intents==2026.12.1` (github.com/OHF-Voice/intents tag `2026.12.1` → `8c750843bf183c9a4596081e0b3c07b69d8e77c9`) |
| その他の新しい依存 | `gazetteer-matcher==1.1.0` (hassil の後ろで動く英語専用の fallback。後述) |

方法: `git clone --depth 1 --filter=blob:none --sparse` で取得し、ファイルを読むだけ (何も実行していない)。以下の「保証」はコードとテストから言えること、「意図」は docstring・コメント・prompt 文言から読み取れる設計意図で、コードによる強制はない。

注意: 古い HA の資料と構成が変わっている。
- `AssistAPI` は `helpers/llm.py` から `homeassistant/components/llm/__init__.py` に移った。ツールは各 integration の `llm.py` platform (`async_get_tools`) から集められる。
- 公開エンティティの一覧は `homeassistant/components/homeassistant/llm.py::async_get_exposed_entities` にある (旧 `_async_get_exposed_entities`)。
- この HEAD には hassil の **fuzzy matching はない** (`grep -i fuzzy` で 0 件)。テンプレート外の言い回しや聞き間違えた名前は `gazetteer.py` (`GazetteerFallback`, gazetteer-matcher) が受け持つが、**`LANGUAGE = "en"` 専用**。

---

## 1. Default agent の意図認識: いつ動くか / match・no-match・曖昧・失敗の区別

**入口**
- `conversation.async_converse` → `ConversationEntity.internal_async_process` → `DefaultAgent._async_handle_message`
  - https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/agent_manager.py#L91
  - https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L477
- 処理順: (1) sentence trigger (`async_recognize_sentence_trigger`) → (2) `async_recognize_intents` → (3) 結果が空か `unmatched_entities` があれば gazetteer fallback (en のみ) → (4) `_async_process_intent_results`。

**`_recognize` の段階** (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L867)。結果は `IntentCache` に入る。
1. `_recognize_strict`: **公開** entity 名の slot list で `hassil.recognize_ranked`。custom sentence が最上位なら builtin の結果は捨てる。名前がマッチしても、その entity がサテライトのエリア (context area) と違う場所にあれば、名前なしの候補を先に試す (結果は最大 2 件)。https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L1741
2. `strict_intents_only=True` (prefer-local 経路) ならここで `[]` を返す。
3. **非公開**名を含めて再度 strict match。成功しても「エラー文を出すため」の結果で、実行時に `async_match_targets` が `ASSISTANT` で失敗する前提 (コード内コメント)。
4. `_recognize_unknown_names`: `recognize_all(allow_unmatched_entities=True)` で、リテラル一致が最大の候補を 1 つ選ぶ (順位は「matched literal chunks → 一致した entity 数 → unmatched の少なさ → range の unmatched を優先 → name を含む」)。https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L1005

**結果の区別** (`_async_process_intent_result` https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L555)

| 状況 | コード上の扱い | `IntentResponseErrorCode` |
|---|---|---|
| no-match (`result is None`) | `_make_error_result(NO_INTENT_MATCH, error "no_intent")` | `NO_INTENT_MATCH` |
| 意図は分かったが slot が未解決 (`result.unmatched_entities`) | `_get_unmatched_response` が area / floor / name / range ごとにエラーキーを選ぶ https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L1901 | `NO_VALID_TARGETS` |
| match したがターゲットが解決できない (`MatchFailedError`: 0 件、`DUPLICATE_NAME`、`MULTIPLE_TARGETS`、`INVALID_AREA` …) | `_get_match_error_response` https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L2061 | `NO_VALID_TARGETS` |
| ターゲットは解決したが handler が失敗 (`IntentHandleError`) | `err.response_key` or `handle_error` | `FAILED_TO_HANDLE` |
| 想定外の例外 (`IntentUnexpectedError`) | `handle_error` | `UNKNOWN` |

`except` の 3 分岐: https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L678 / https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L690 / https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L705 (`_async_execute_intent`, https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L637)。

**「曖昧」の扱い**
- 候補が複数 (`_recognize_strict` が 2 件を返したとき): `_async_process_intent_results` が順に試し、`_found_no_targets(response)` が偽になった最初の結果を採用する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L532、判定 https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L1844)。途中の試行は `discard_no_targets=True` なので chat log に tool call を残さない (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L713)。
- 同名の entity: `async_match_targets` が preferences (サテライトの area / floor) で絞り込み、それでも残れば `DUPLICATE_NAME` で**失敗**する。**ユーザーに聞き返す対話 (どちらですか?) は実装されていない**。エラー文を返して終わる。
- `_MATCH_ERROR_CODES = (NO_INTENT_MATCH, NO_VALID_TARGETS)` が「その文は当てはまらなかった」と「実行に失敗した」を分ける境界 (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L245)。

**テスト**: `tests/components/conversation/test_default_agent.py` の `test_error_no_intent` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L1744)、`test_error_duplicate_names` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L1765)、`test_duplicate_names_resolved_with_device_area` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L471)、`test_unexposed_entities_skipped` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L418)、`test_error_multiple_targets_without_name_is_spoken` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L1220)。gazetteer は `test_default_agent_gazetteer.py::test_not_used_for_other_languages` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent_gazetteer.py#L220)。

**保証と意図**: 上の分類は `IntentResponseErrorCode` として必ず付く (保証)。曖昧さは「失敗 + エラー文」で、解消のための対話はない。

---

## 2. LLM agent への委譲 (prefer local intents) / handler 失敗時の fallback / 二重実行の回避

**経路**: Assist pipeline (`assist_pipeline/default_pipeline.py::recognize_intent`)。agent が LLM (例: Ollama) で `pipeline.prefer_local_intents=True` のとき:
1. sentence trigger を試す (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/assist_pipeline/default_pipeline.py#L731)
2. LLM agent が `ConversationEntityFeature.CONTROL` を持つなら `intent_filter=_async_local_fallback_intent_filter` を付ける。このフィルタで `HassGetState` と `MediaSearchAndPlay` はローカルで扱わず LLM に回る (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/assist_pipeline/default_pipeline.py#L71、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/assist_pipeline/default_pipeline.py#L753)
3. `conversation.async_handle_intents(...)` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/assist_pipeline/default_pipeline.py#L760) → `DefaultAgent.async_handle_intents` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L1706):
   - `strict_intents_only=True` (公開 entity と完全な言い回しだけ。unknown-names 段も gazetteer も使わない。gazetteer.py の docstring が理由を書いている https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/gazetteer.py#L1)
   - 結果がない → `None`
   - `_found_no_targets(response)` が真 (= `NO_INTENT_MATCH` / `NO_VALID_TARGETS` / 対象 0 件の `QUERY_ANSWER`) → `None`
   - **それ以外 (`FAILED_TO_HANDLE`、`UNKNOWN` を含む) は response をそのまま返す**
4. `None` のときだけ `conversation.async_converse(agent_id=LLM)` に fallback する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/assist_pipeline/default_pipeline.py#L789)

**Q: intent が match した後に handler が失敗したら LLM に fallback するか? → しない (コードとテストで保証)**
- `test_handle_intents_with_response_errors` が `NO_INTENT_MATCH`/`NO_VALID_TARGETS` → `None`、`FAILED_TO_HANDLE`/`UNKNOWN` → response 返却を parametrize で固定している: `tests/components/conversation/test_default_agent.py` L3962-L4012 (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L3972)
- `test_handle_failed_intents` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L4042): `MatchFailedError` は chat log に `["system","user"]` しか残さない。`IntentHandleError`/`IntentUnexpectedError` は `assistant` (external tool call) と `tool_result` を残す。
- pipeline 側: `test_prefer_local_intents` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/assist_pipeline/test_pipeline.py#L1208、`async_converse` が呼ばれないことを assert)、`test_prefer_local_intents_match_failed` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/assist_pipeline/test_pipeline.py#L1292、「ターゲットのないローカル intent は agent に痕跡を残さない」)。

**二重実行の回避 (何が保証されているか)**
- ローカルから LLM への引き継ぎは「何も実行していない」ことが確かなときだけ起きる。`NO_VALID_TARGETS` は `DynamicServiceIntentHandler.async_handle` が `async_match_targets` の後、service call の**前**に `MatchFailedError` を投げる (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L1108)。handler が失敗したら fallback しないので、「ローカルが部分的に実行し、LLM がもう一度実行する」経路は**構造的に塞がれている**。
- 例外: カスタム handler が副作用の**後**に `MatchFailedError` を投げると、この前提は破れる (規約に依存していて、型では強制されない)。
- `_async_execute_intent` は `discard_no_targets and _found_no_targets` のとき tool call を chat log に残さない (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L713)。LLM が「実行済み」と誤解する履歴を作らないためのもの。
- **LLM ループ内の重複呼び出し (同じ turn で同じ tool を 2 回呼ぶ) を防ぐ仕組みは HA にない**。Ollama は `MAX_TOOL_ITERATIONS = 10` で回数の上限があるだけ (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/ollama/entity.py#L36、loop https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/ollama/entity.py#L265)。`ChatLog.async_add_assistant_content` は 1 つの assistant message 内の tool call をすべて `async_create_task` で**並列**に起動する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/chat_log.py#L578)。順序の保証も重複排除もない。

---

## 3. Intent と slot の構築、ドメイン型への変換、ターゲット解決、公開範囲と権限

**slot 構築** (default agent): `RecognizeResult.entities_list` → `{name: {"value": entity.value, "text": entity.text or value}}` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L604、`_async_process_intent_result` 内)。サテライトの area があれば `preferred_area_id` を足す (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L662)。hassil の段階でも `_make_intent_context` が area を context として渡し、area を省略した文を満たす (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L1480)。

**`intent.async_handle`** (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L99): `Intent(platform, slots, text_input, context, language, assistant, device_id, satellite_id, conversation_agent_id)` を作って handler を呼ぶ。`probatio.Invalid` は `InvalidSlotInfo`、それ以外の例外は `IntentUnexpectedError` に変わる。

**型への変換**: `IntentHandler.slot_schema` を probatio で検証する (`async_validate_slots`、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L921)。例: 時間は `cv.positive_int`、domain は list。`DynamicServiceIntentHandler` は name / area / floor / domain / device_class を `MatchTargetsConstraints` に詰め、`assistant=intent_obj.assistant` を設定する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L1145)。constraint が 1 つもなければ `IntentHandleError("cannot target all devices")`。

**ターゲット解決** `async_match_targets` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L597)。フィルタ順は domain → state → name/alias (`_normalize_name` = `strip().casefold()` の完全一致) → features → device_class → floor → area → **exposure** (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L746) → 重複名の解消 (preferences の floor / area) → `single_target`。
- `MatchFailedReason` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L233): `NAME, AREA, FLOOR, DOMAIN, DEVICE_CLASS, FEATURE, STATE, ASSISTANT, INVALID_AREA, INVALID_FLOOR, DUPLICATE_NAME, MULTIPLE_TARGETS`
- テスト: https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/helpers/test_intent.py#L200 (`test_async_match_targets`)、`ASSISTANT` は https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/intent/test_temperature.py#L539

**公開範囲 (exposure) の強制**
- `async_should_expose(hass, assistant, entity_id)` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/homeassistant/exposed_entities.py#L689) は entity registry options の `should_expose` を見る。未設定なら `DEFAULT_EXPOSED_DOMAINS` などで既定値を決めて保存する。
- default agent は `assistant=DOMAIN` (= "conversation") で `intent.async_handle` を呼ぶ。LLM 経路は `ConversationInput.as_llm_context` が `assistant=DOMAIN` を入れ (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/models.py#L118)、`IntentTool.async_call` がそれを渡す (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/llm.py#L490)。**どちらの経路も実行時に exposure をチェックする** (保証)。
- 注意: `constraints.assistant` が `None` なら exposure チェックは飛ばされる (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L621)。`assistant` を付けずに `async_handle` を呼ぶ自作経路では効かない。

**権限 (HA ユーザーの permission)**
- service call は `context=intent_obj.context` で実行される。entity service では `_get_permissible_entity_candidates` / `entity_service_call` が `context.user_id` の `POLICY_CONTROL` を確認する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/service.py#L653)。**`user_id` のない context (例: 匿名のサテライト) では user permission のチェックは実質ない**。
- タイマーは `_async_get_user_permissions` で個別に確認する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/timers.py#L667)。
- `HomeAssistantAPI` (admin 用 API) は `requires_admin=True` で `async_get_authorized_api_instance` が拒否する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/llm.py#L133)。`AssistAPI` は admin 不要で、範囲は exposure で区切られる (docstring https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/llm/__init__.py#L142)。
- `chat_session.async_get_chat_session` は同じ `conversation_id` を別の `user_id` が使うと `Unauthorized` にする (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/chat_session.py#L120)。

**非同期実行の注意**: `DynamicServiceIntentHandler.service_timeout = 0.2` 秒。それより遅い service call はバックグラウンドで続き、その失敗は response に反映されない (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L1000、`_run_then_background` https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L1292)。部分的な失敗は `failed_results` に入り、全部が失敗したときだけ `IntentHandleError` になる (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L1247)。

---

## 4. LLM に見せる tools / targets / args と、LLM 提案と実行時チェックの責任分担

**API と tools** (Assist API、`api_id="assist"`)
- `AssistAPI.async_get_api_instance` → `components/llm.async_get_tools` が全 integration の `llm.py` platform を domain 順で集める (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/llm/__init__.py#L87)。
- `intent/llm.py` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/llm.py#L144):
  - `LLM_INTENTS` = HassTurnOn / TurnOff / CancelAllTimers / SetPosition / StopMoving
  - `TIMER_INTENTS` (Start / Cancel / Increase / Decrease / Pause / Unpause / Status) は `async_device_supports_timers(device_id)` のときだけ出す (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/llm.py#L37、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/llm.py#L46)
  - handler の `platforms` と公開 domain が重ならない tool は出さない (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/llm.py#L159)
  - `intent__schedule_command` (遅延コマンド) を追加する
  - prompt (`DEVICE_CONTROL_TOOL_USAGE_PROMPT` https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/llm.py#L135) とサテライトの area 文 ("You are in area X … generic commands … should target this area")
- `homeassistant/llm.py` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/homeassistant/llm.py#L688): `homeassistant__GetLiveContext` と、公開 entity の **Static Context (YAML: names, domain, areas)** を system prompt に入れる (`async_get_exposed_entities` https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/homeassistant/llm.py#L97)。
- その他: light / climate / fan / media_player / todo / calendar / script / scene … の各 `llm.py` が domain 固有の tool を出す (本調査では中身を未確認)。

**tool schema**: `IntentTool` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/llm.py#L424) は `intent_handler.slot_schema` をそのまま `parameters` にし、`preferred_area_id/floor_id` だけ LLM から隠す (実行時にデバイスの area から補う)。OpenAPI への変換は `selector_serializer`。Ollama は `_format_tool` で `{"type":"function",...}` にする (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/ollama/entity.py#L41)。Ollama 側の補正は `_parse_tool_args` (空値を除き、JSON 文字列を修復する) だけ。

**実行時チェック (保証されているもの)**
1. tool 名が存在すること (`APIInstance.async_call_tool`、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/llm.py#L263)
2. slot schema の型と範囲 (probatio)
3. ターゲット解決と **exposure** (`async_match_targets`、assistant="conversation")
4. HA user permission (service 層、`user_id` があるとき)
5. handler 固有の前提 (feature support `async_test_feature`、timer device など)
6. 失敗は `ToolResult(error=True)` として LLM に返る (`chat_log.async_add_assistant_content` の except、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/chat_log.py#L540)

**発話との意味的な整合 (方向や意図) の検証 → していない (確認済み)**
- `IntentTool.async_call` は `intent.async_handle(..., text_input=None, ...)` で呼ぶ (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/llm.py#L487)。**handler はユーザー発話を受け取らない**。
- `ChatLog.async_add_assistant_content` は LLM の tool call を名前で引いてそのまま実行する。発話、ドメイン、否定、方向 (on/off、up/down) と照らし合わせる処理はどこにもない。
- 「lock は HassTurnOn」「area を優先」などの対応は **prompt 文言による誘導 (意図) だけ**。
- 例: 発話「消さないで」に LLM が `HassTurnOff` を提案すると、対象が公開されていて権限があれば**実行される**。
- 唯一の構造的な制限は「どの tool / entity を見せるか」(exposure と timer device の有無) で、発話ごとに tool を絞る仕組みはない。

**否定や引用の扱い**: `helpers/llm.py`、`conversation/*`、`intent/llm.py`、`homeassistant/llm.py`、`assist_pipeline/default_pipeline.py` を `negat|quot` で grep して 0 件。既定の prompt は "You are a voice assistant for Home Assistant. Answer questions about the world truthfully…" だけ (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/llm.py#L55)。**否定、仮定、引用 (「『消して』って言ったら」) の扱いは LLM 任せ**。hassil 側は文テンプレートに一致しなければ match しないので、否定文は結果として no-match になりやすい。ただしそれは否定を検出しているからではない。

---

## 5. 決定的経路の結果が ChatLog と次のターンにどう届くか

- `conversation_id`: `chat_session.async_get_chat_session` が、未指定なら ULID を生成し、既存のセッションなら再利用する。**期限切れの ULID が渡されたら新しく発番**し、ULID でない独自 ID ならそのまま使う (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/chat_session.py#L168)。`CONVERSATION_TIMEOUT = 5 分` で破棄 (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/chat_session.py#L32)。
- `async_get_chat_log` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/chat_log.py#L72): turn 中なら `ConversationBusyError`、同じ発話を重ねて追加しない、turn 終了時に何も応答がなければ `"(no response)"` を追加する。
- **Default agent が直接処理した場合**: `_async_execute_intent` が `AssistantContent(tool_calls=[ToolInput(tool_name=<intent名>, tool_args=<slot値>, external=True)])` と `ToolResultContent(result=IntentResponseDict(intent_response))` を `async_add_assistant_content_without_tools` で記録する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L733、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L742)。その後、発話用のテキスト `AssistantContent(content=speech)` を追加する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L520)。
- **prefer-local の pipeline 経路**: 同じ chat_log に tool call と結果が入る。さらに pipeline が `async_add_assistant_content_without_tools(AssistantContent(agent_id=HOME_ASSISTANT_AGENT, content=speech))` を追加する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/assist_pipeline/default_pipeline.py#L777)。
- `async_add_assistant_content_without_tools` は非 external の tool call を拒否する (`ValueError`) (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/chat_log.py#L516)。ローカル結果は必ず「外部で実行済みの記録」として入り、ChatLog が再実行することはない (保証)。
- **次のターン**: 同じ `conversation_id` なら LLM agent はこの履歴を見る。Ollama の `_convert_content` は external の tool call も通常の `assistant.tool_calls` と `tool` メッセージに変換する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/ollama/entity.py#L90)。LLM は「前のターンで HassTurnOn(name=X) が action_done だった」ことを知った上で「やっぱり消して」などを解釈する。ただし**照応の解決は LLM 任せ**。
- 決定的経路で照応 ("it/them") を解決するのは gazetteer (en のみ) だけ: `async_remember` / `async_forget` で conversation ごとに直前のターゲットを保持する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/gazetteer.py#L241)。hassil 単体には照応はない。
- 失敗した turn: `async_add_error` が未回答の tool call に error の `ToolResultContent` を補い、`"Error: …"` を追加する (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/chat_log.py#L469)。
- `continue_conversation` は最後の assistant 文が `?` で終わるかどうかだけで決まる (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/chat_log.py#L416)。聞き返しの状態を持つ機構はない。
- テスト: https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L4334 (`test_intent_tool_call_in_chat_log`: `external is True`、`tool_name=="HassTurnOn"`)、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L4461 (error response)、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_chat_log.py#L412 (`test_failed_turn_tool_call_result`)、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/ollama/test_conversation.py#L472 (`test_history_conversion`)。

---

## 6. タイマー、キャンセル、省略ターゲット、複数アクション、確認、失敗報告

**タイマー** (`homeassistant/components/intent/timers.py`)
- `StartTimerIntentHandler` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/timers.py#L1012): slot は `hours|minutes|seconds` (`cv.positive_int`、どれか 1 つが必須)、`name`、`conversation_command`。
  - timer device ではなく timer list entity もない場合は `TimersNotSupportedError` (`FAILED_TO_HANDLE`)
  - `conversation_command` は default agent のときだけ recognize で事前検証する (`_validate_conversation_command` https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/timers.py#L1107)
  - LLM 向けには `conversation_command` を schema から外し、`intent__schedule_command` に回す (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/llm.py#L180)
- タイマーの特定 `_async_find_timer` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/timers.py#L748)。順に status → name (`casefold` の完全一致) → area 名 → **開始時の長さ (`start_hours/minutes/seconds`、例「5 分のタイマー」)** → フィルタがなく 1 件ならそれ → device_id → device の area → floor で絞り、各段で 1 件になったら決定する。
  - 複数残る → `MultipleTimersMatchedError` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/timers.py#L227、response_key `multiple_timers_matched`)
  - 0 件 → `TimerNotFoundError`
  - どちらも `IntentHandleError` なので `FAILED_TO_HANDLE`。**聞き返しはしない**。prefer-local 経路では LLM にも回らない (§2)。
- `CancelTimer` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/timers.py#L1150) は `_async_find_timer` を使う。`CancelAllTimers` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/intent/timers.py#L1171) は `_async_find_timers` で area 指定の全件をキャンセルする。
- テスト: https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/intent/test_timers.py#L652 (`test_disambiguation`)、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/intent/test_timers.py#L1713、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/intent/test_timers.py#L1906 (area での CancelAll)、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L2120 (`test_error_multiple_timers_matched`)。

**ターゲットの省略 (サテライトの area / floor)**
- hassil: `_make_intent_context` が area を `_METADATA_FROM_CONTEXT` 付きで渡し、area を省いた文を満たす。
- 実行: `preferred_area_id` で同名 entity や `single_target` を絞る。
- LLM: `async_get_match_preferences` で preferred area / floor を補う (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/llm.py#L352)。prompt で "all generic commands … should target this area" と誘導するが、これは**意図であって保証ではない**。
- area のないデバイスでは "ask the user to specify an area" と prompt に書くだけ。
- テスト: https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent.py#L751 (`test_satellite_area_context`)。

**1 発話に複数アクション**
- hassil: 1 文 → 1 intent。複数の intent を同時に実行する経路はない (`_async_process_intent_results` は「最初にターゲットが見つかった 1 件」を採用する)。
- gazetteer (**en のみ**、default agent 単体のときだけ): `_async_process_frames` が frame を順に実行し、**最初のエラーで止める** (先に成功したものは巻き戻さない)。結果は `_merge_intent_responses` でまとめる (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L830、https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L1853)。テスト https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/tests/components/conversation/test_default_agent_gazetteer.py#L136。
- LLM: 1 message に複数の tool call を入れられ、**並列に実行される** (§2)。

**確認 (confirmation)**: conversation / intent / helpers/intent.py を `confirm` で grep して 0 件。**実行前に確認する仕組みはない**。`ToolAnnotations(destructive, idempotent, read_only)` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/llm.py#L200) はメタデータとして付くだけで、実行の可否には使われていない (Assist 経路では、読んだ範囲に参照箇所はなかった)。

**失敗の報告**
- `IntentResponseErrorCode` (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/helpers/intent.py#L1423): `NO_INTENT_MATCH / NO_VALID_TARGETS / FAILED_TO_HANDLE / UNKNOWN`。
- 発話文: `_get_error_text` が言語ごとの `error_responses` (home-assistant-intents) から選んで Jinja でレンダリングする。キーの訳がなければ、その言語の `no_intent`、それもなければ英語の既定文を使う (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L1526)。
- 部分的な失敗は `success_results` と `failed_results` に分かれる (§3)。
- LLM 経路の失敗は `ToolResult(error=True, data={"error": 型名, "error_text": …})` として LLM に渡る。**ユーザーにどう伝えるかは LLM 任せ**。

---

## 7. 日本語に関する点

- **HA core 側に日本語専用のコードはない**。言語は `language_util.matches` で intents の variant を選ぶだけ (https://github.com/home-assistant/core/blob/8f3cfb1422b40147139baffdb5ae41db6d036ac8/homeassistant/components/conversation/default_agent.py#L1281)。名前の照合は `strip().casefold()` で、**NFKC 正規化はしない** (全角と半角の違いは吸収されない)。
- hassil v3.13.1: `settings.ignore_whitespace` が有効な言語では CJK 文字の間の空白を無視する (`CJK_WHITESPACE`、hassil `hassil/util.py` L30、`recognize.py` L194)。数の読みは `unicode_rbnf` (`hassil/numbers.py::get_rbnf_engine`) で、言語コードから地域なしの言語へ fallback する。
  - permalink: https://github.com/OHF-Voice/hassil/blob/413bb63aaa7ccb5700ef1015b279c21df6a02050/hassil/util.py#L30
- home-assistant-intents 2026.12.1 の `sentences/ja/` にあるのは **`HassTurnOn`, `HassTurnOff`, `HassLightSet`, `HassGetCurrentTime` の 4 intent だけ** (GitHub API で `OHF-Voice/intents@2026.12.1` を確認)。**日本語ではタイマー系の intent は hassil で match しない**。日本語のタイマーは LLM 経路 (timer device がある場合) に頼ることになる。`ja/_common.yaml` には error responses (例 `no_intent: "すみません、理解できませんでした"`) があり、`ignore_whitespace` の設定は見つからなかった。
- gazetteer fallback は `en` 専用なので、日本語では「言い回しの揺れ」や「聞き間違えた名前」を拾わない。

---

## 8. 保証と意図のまとめ

| 観点 | コードで保証 | 設計意図のみ (prompt やコメント) / 未実装 |
|---|---|---|
| no-match と失敗の区別 | `IntentResponseErrorCode` 4 種、`_MATCH_ERROR_CODES` | — |
| handler 失敗時に LLM へ fallback しない | `async_handle_intents` + テスト | — |
| LLM ループ内の重複実行防止 | — (反復上限 10 だけ) | 未実装 |
| exposure | `async_match_targets(assistant=…)` | `assistant=None` の呼び出しでは無効 |
| user 権限 | service 層 (`user_id` があるとき) | 匿名 context では効かない |
| LLM 提案の意味 (方向・否定) の検証 | — | 未実装 (prompt での誘導だけ) |
| 曖昧さの聞き返し | — (エラー文だけ) | 未実装 |
| 確認 | — | 未実装 |
| 省略ターゲット | hassil context + `preferred_area_id` | LLM には prompt で誘導するだけ |
| 複数アクション | gazetteer (en)、LLM の並列 tool call | hassil 単体では不可 |

---

## 9. MAJEL との対応表

MAJEL 側 (読んだだけ): `app/src/services/intent.ts` (`analyze` / `route`)、`app/src/services/llm.ts` (`chat`: router、Action Gate `plan.allowed.has(call.name)`、`MAX_TOOL_ROUNDS=5`、同じ turn 内の重複 skip、`claimsAction` の検出)。

| # | HA の概念 | MAJEL の類似概念 | 主な違い |
|---|---|---|---|
| 1 | `DefaultAgent._recognize` (hassil テンプレートの strict match → 非公開名 → unknown names) と `IntentResponseErrorCode` による分類 | `analyze()` (正規表現の LEXICON でドメイン集合、`negated` / `hypothetical` / `unsupported` / `vagueAction`) と `route()` の `Route.kind` (`answer` / `act` / `unsupported` / `clarify`) | HA は「文 → intent + slot」まで決定的に決めて自分で実行する。MAJEL の Router は「ドメイン」を決めるだけで、実行内容は LLM が提案する。曖昧なとき HA はエラー文で終わり、MAJEL は `clarify` で聞き返す |
| 2 | prefer-local: `async_handle_intents` が `None` のときだけ LLM へ fallback。`FAILED_TO_HANDLE` では fallback しない | Router が `unsupported` / `clarify` / `answer(toolChoice none)` で LLM の tool 実行を止める。決定的に実行する経路はない (常に LLM が提案) | HA は「ローカルで実行したら LLM に回さない」で二重実行を避ける。MAJEL は同じ turn 内の `done` Map で同一 call を skip する。**HA の LLM ループにはこの重複防止がない** |
| 3 | `async_match_targets` + `MatchFailedReason` + `async_should_expose(assistant)` + service 層の `POLICY_CONTROL` | `tools/definitions.ts` の tool ごとの `domain` と `executeTool` (エンティティ解決や exposure の概念はない。機器が少ない) | HA の安全境界は「どの entity を見せ、触らせるか」。MAJEL は「この発話でどのドメインの tool を許すか」 |
| 4 | `AssistAPI` / `IntentTool` (slot_schema → tool schema)、`GetLiveContext`、Static Context prompt。**発話と tool call の意味的な整合は検証しない (`text_input=None`)** | **Action Gate**: LLM の提案した tool が `route(analysis).allowed` (発話のドメイン) に入っていなければ `DENIED_RESULT` を返し、1 回だけ選び直させる | HA に Action Gate に当たるものはない。HA は「公開範囲」で静的に絞り、MAJEL は「発話ごとに」動的に絞る。否定と仮定は HA では LLM 任せ、MAJEL では `negated` / `hypothetical` → `answer` (操作 tool を許さない) |
| 5 | ChatLog: ローカル実行を `external=True` の tool call と result として記録し、次のターンの LLM が見る。5 分のセッション、ULID の `conversation_id` | `conversationHistory` の `tools: exchanges` と `previousDomains()` (直前の turn の操作ドメインを `FOLLOW_UP` で引き継ぐ) | HA の決定的経路での照応は gazetteer (en) だけ。MAJEL は Router で「続き」のドメインを引き継ぐ (日本語の正規表現) |
| 6 | タイマー: name → area → 開始時の長さ → device → area/floor で特定し、曖昧なら `MultipleTimersMatchedError` (聞き返さない)。確認はない。複数アクションは gazetteer (en) か LLM の並列 call。失敗は error_responses (言語ごと) | `TIMER_ASK` (時間がなければ聞き返す)、`stopsTimer`、ツールを順番に実行 (「キャンセルしてからセット」の依存を守る)、`failureReply` / `NOT_DONE_REPLY` (実行していないのに「しました」と言う応答を抑える)、`analysis.domains.size<=1` なら `actionReply` を決定的に読み上げる | HA は並列実行で順序の保証がない。MAJEL は逐次実行。HA は LLM 経路の失敗をどう話すかを LLM に任せ、MAJEL は決定的な文言で上書きする。日本語のタイマー intent は HA の intents にない |
| 7 | 日本語: core に専用処理はない。hassil の `ignore_whitespace` / rbnf、ja の intents は 4 種だけ | `text.normalize("NFKC")` と、かな・漢数字を含む正規表現 | MAJEL の方が日本語の表記ゆれ (NFKC、ひらがな) に厚い |
