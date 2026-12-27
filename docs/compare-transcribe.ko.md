# 한국어 음성 구간 비교

저장소 루트에서 Python 3.12와 FFmpeg로 실행한다. Studio 프로젝트, 타임라인, 기본 인식 설정을 읽거나 변경할 필요가 없다. 각 실행에 **새 출력 디렉터리**를 지정한다.

```sh
python3.12 tools/compare_transcribe.py ./sample.mp4 12500 20000 \
  --model small=/models/whisper-small-ct2 \
  --model turbo=/models/whisper-large-v3-turbo-ct2 \
  --model cohere-v2=/models/cohere-transcribe-2.0 \
  --model cohere-nano=/models/cohere-transcribe-2.0-nano \
  --reference ./excerpt.ko.txt --out ./comparison-01
```

- 위치 인자는 로컬 파일, 원본 시작 시각(ms, 0 이상), 길이(ms, 1~60000)다. 예시는 12.5초부터 20초를 비교한다. 첫 오디오 트랙을 한 번만 16 kHz 모노 signed PCM16 LE로 추출한다. 끝에서 잘렸다면 JSON의 실제 길이와 요청 길이가 다르다. 다른 실행 간에는 PCM SHA-256도 비교한다.
- 필요한 모델만 한 번씩 지정한다. 이름은 사용자가 붙인 비교용 레이블이다. 디렉터리와 모델 크기의 대응을 확인한다. URL이나 허브 ID 대신 이미 준비된 로컬 디렉터리가 필요하다. 실행 중 패키지 설치, 모델 다운로드, 업로드, 유료 API 호출은 없다.
- 공통으로 NumPy, 모델 폴더의 config.json과 tokenizer.json이 필요하다. Whisper는 faster-whisper와 CTranslate2 model.bin을 사용한다. CPU int8, 4스레드, beam 5, VAD와 이전 텍스트 조건은 끈다.
- Apple Silicon macOS에서는 [MLX Audio의 두 체크포인트 설명](https://github.com/Neywa-Labs/mlx-audio/blob/main/mlx_audio/stt/models/cohere_asr_v2/README.md)에 맞는 cohere_asr_v2 지원 버전과 전체 safetensors 체크포인트를 준비한다. processor_config.json과 alignment_tokenizer 등 부속 파일도 유지한다. [로더](https://github.com/Neywa-Labs/mlx-audio/blob/main/mlx_audio/stt/utils.py)에 로컬 Path를 넘기고 [generate](https://github.com/Neywa-Labs/mlx-audio/blob/main/mlx_audio/stt/models/cohere_asr_v2/cohere_asr_v2.py)에 16 kHz 배열, ko, verbatim과 단어 시간 옵션을 전달한다.
- 정답은 같은 구간만 담은 UTF-8 평문이다. 자막 번호와 시각은 제외한다. 정답이 없으면 --reference를 생략한다. JSON에는 로컬 경로와 전사문이 들어가므로 출력 위치를 확인한다.

## report.json 읽기

각 results 항목의 loadMs는 모듈 로딩을 포함한 모델 준비 시간, transcribeMs는 배열 변환부터 단어 결과 수집까지의 벽시계 시간이다. FFmpeg 추출은 제외한다. 첫 실행 비용과 캐시, 서로 다른 하드웨어 및 디코딩 조건이 영향을 준다.

| status | 의미 |
| --- | --- |
| ok | 전사와 단어 시간 수집 완료. 정확도는 accuracy에서 별도 확인 |
| no_text | 전사 결과가 비었음. 실제 무음 여부는 별도 확인 |
| partial | 정렬 실패, 시간 누락·역전·겹침, 구간 밖 시각 또는 전사와 유효 단어 불일치 |
| unavailable | 의존성, 플랫폼 또는 로컬 파일 미준비. error에 나온 항목을 준비한 뒤 새 경로에 재실행 |
| error | 모델 로드, 인식 또는 결과 처리 실패. stage와 error 확인 |

- words의 startMs/endMs, gapsMs, quietRangesMs와 NAME.srt는 모두 **원본 기준**이다. SRT는 유효한 단어마다 한 큐를 쓰며 유효한 단어가 없으면 만들지 않는다. 문제 단어는 JSON의 issue, unalignedWords, alignmentError로 확인한다. 시간 보간은 하지 않는다. probability는 Whisper가 반환한 유한값만 기록한다.
- quietRangesMs는 20 ms 단위 RMS가 −45 dBFS 이하로 500 ms 이상 이어진 범위다. quietWordCount는 그 범위에 일부라도 걸친 유효 단어 수다. gapsMs는 양끝을 포함해 유효 단어로 덮이지 않은 500 ms 이상 구간이다. 둘 다 재청취용 단서이며 누락이나 환각 판정은 아니다.
- accuracy는 전체 전사와 정답에 NFKC, casefold를 적용하고 공백과 유니코드 구두점을 제거한다. CER은 문자 단위 최소 편집 거리 / 정답 문자 수이며 1을 넘을 수 있다. 동률이면 삭제, 삽입 순으로 적은 경로를 택한다. deletions는 삭제 글자 수다. 정규화한 정답이 비면 not_measured이며 CER과 삭제 수는 null이다. 단어 경계의 정확도는 측정하지 않는다.
- 종료 코드 0은 ok 또는 no_text, 1은 하나 이상의 partial/unavailable/error, 2는 인자·파일·추출 오류다. 모델별 실패는 다른 모델의 실행을 막지 않는다.

합성 WAV와 모의 어댑터 검증은 `python3.12 -B -m unittest -v tests.test_compare_transcribe`로 실행한다. 모델과 네트워크는 필요 없다.
