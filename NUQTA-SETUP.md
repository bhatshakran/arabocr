# Nuqta Arabic OCR setup

CaptionReader now isolates the complete printed Arabic word before recognition. This matters for words such as `دُودَةٌ`, where several letters are correctly disconnected on the page but still form one lexical word.

## Windows

1. Install Ollama from its official Windows installer.
2. Double-click `setup-nuqta-windows.bat`.
3. Wait for the one-time Nuqta download to finish.
4. Start CaptionReader with `start-windows.bat`.
5. Open **Vocabulary settings**, choose **Nuqta local only**, and click **Check Nuqta**.

## macOS or Linux

```sh
chmod +x setup-nuqta-mac-linux.sh start-mac-linux.sh
./setup-nuqta-mac-linux.sh
./start-mac-linux.sh
```

## Storage and memory

The recommended quantized model is about 560 MB and its vision projector is about 205 MB. Allow roughly 765 MB for the first download and about 2 GB of free RAM while it is running.

## Privacy

After the first model download, Nuqta recognition runs locally through Ollama. The selected PDF word crop is not sent to a cloud OCR provider. Gemini Vision is used only when you explicitly select it, or select Smart mode and provide a Gemini API key.

## Troubleshooting

- **Ollama is not running:** launch Ollama, then click **Check Nuqta** again.
- **Model not installed:** run the setup script again.
- **First lookup is slow:** the model is loaded into memory on the first request. Later lookups are faster.
- **A crop contains the wrong row:** tap near the middle of the Arabic word's main letter bodies, not on the picture or English label.
