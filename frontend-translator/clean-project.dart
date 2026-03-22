import 'dart:io';
import 'dart:convert';
import 'package:path/path.dart' as path;

class TranslationCleaner {
  final String projectRoot;
  late final String arbDirectory;
  late final String libDirectory;

  TranslationCleaner(this.projectRoot) {
    arbDirectory = path.join(projectRoot, 'lib', 'l10n');
    libDirectory = path.join(projectRoot, 'lib');
  }

  Future<void> cleanArbFiles() async {
    print('🔍 Starting translation cleanup process...');

    // Get all .arb files
    final arbFiles = await _getArbFiles();
    if (arbFiles.isEmpty) {
      print('❌ No .arb files found in $arbDirectory');
      return;
    }

    print('📁 Found ${arbFiles.length} .arb files');

    // Get all translation keys used in Dart files
    final usedKeys = await _getUsedTranslationKeys();
    print('🔑 Found ${usedKeys.length} used translation keys');

    // Process each .arb file
    for (final arbFile in arbFiles) {
      await _processArbFile(arbFile, usedKeys);
    }

    print('✅ Cleanup process completed!');
  }

  Future<List<File>> _getArbFiles() async {
    final directory = Directory(arbDirectory);
    if (!directory.existsSync()) {
      return [];
    }

    return directory.listSync().whereType<File>().where((file) => file.path.endsWith('.arb')).toList();
  }

  Future<Set<String>> _getUsedTranslationKeys() async {
    final usedKeys = <String>{};
    final dartFiles = await _getDartFiles();

    print('🔍 Scanning ${dartFiles.length} Dart files...');

    for (final dartFile in dartFiles) {
      final content = dartFile.readAsStringSync();

      // Find all translations.key patterns
      final regex = RegExp(r'translations\.([a-zA-Z_][a-zA-Z0-9_]*)');
      final matches = regex.allMatches(content);

      for (final match in matches) {
        usedKeys.add(match.group(1)!);
      }

    }

    return usedKeys;
  }

  Future<List<File>> _getDartFiles() async {
    final dartFiles = <File>[];
    final directory = Directory(libDirectory);

    await for (final entity in directory.list(recursive: true)) {
      if (entity is File && entity.path.endsWith('.dart')) {
        // Skip generated files
        if (!entity.path.contains('.g.dart') &&
            !entity.path.contains('.freezed.dart') &&
            !entity.path.contains('.gr.dart')) {
          dartFiles.add(entity);
        }
      }
    }

    return dartFiles;
  }

  Future<void> _processArbFile(File arbFile, Set<String> usedKeys) async {
    print('📝 Processing ${path.basename(arbFile.path)}...');

    final content = arbFile.readAsStringSync();
    Map<String, dynamic> translations;

    try {
      translations = jsonDecode(content);
    } catch (e) {
      print('❌ Error parsing ${arbFile.path}: $e');
      return;
    }

    final usedTranslations = <String, dynamic>{};
    final unusedTranslations = <String, dynamic>{};
    final metadata = <String, dynamic>{};

    // Separate translations based on usage
    translations.forEach((key, value) {
      if (key.startsWith('@')) {
        // This is metadata (like @skip, @@locale, etc.)
        metadata[key] = value;
      } else if (usedKeys.contains(key)) {
        usedTranslations[key] = value;
      } else {
        unusedTranslations[key] = value;
      }
    });

    // Create new organized content
    final buffer = StringBuffer();
    buffer.writeln('{');

    // Add metadata first
    final sortedMetadata = metadata.entries.toList()..sort((a, b) => a.key.compareTo(b.key));
    for (var i = 0; i < sortedMetadata.length; i++) {
      final entry = sortedMetadata[i];
      buffer.writeln(
        _formatJsonEntry(
          entry.key,
          entry.value,
          isLast: i == sortedMetadata.length - 1 && usedTranslations.isEmpty && unusedTranslations.isEmpty,
        ),
      );
    }

    // Add used translations
    if (usedTranslations.isNotEmpty) {
      if (metadata.isNotEmpty) buffer.writeln();

      final sortedUsed = usedTranslations.entries.toList()..sort((a, b) => a.key.compareTo(b.key));
      for (var i = 0; i < sortedUsed.length; i++) {
        final entry = sortedUsed[i];
        buffer.writeln(
          _formatJsonEntry(entry.key, entry.value, isLast: i == sortedUsed.length - 1 && unusedTranslations.isEmpty),
        );
      }
    }

    // Add separator and unused translations
    if (unusedTranslations.isNotEmpty) {
      if (metadata.isNotEmpty || usedTranslations.isNotEmpty) {
        buffer.writeln();
        buffer.writeln('  // ===== UNUSED TRANSLATIONS =====');
        buffer.writeln();
      }

      final sortedUnused = unusedTranslations.entries.toList()..sort((a, b) => a.key.compareTo(b.key));
      for (var i = 0; i < sortedUnused.length; i++) {
        final entry = sortedUnused[i];
        buffer.writeln(_formatJsonEntry(entry.key, entry.value, isLast: i == sortedUnused.length - 1));
      }
    }

    buffer.writeln('}');

    // Write back to file
    arbFile.writeAsStringSync(buffer.toString());

    print(
      '✅ ${path.basename(arbFile.path)}: ${usedTranslations.length} used, ${unusedTranslations.length} unused translations',
    );
  }

  String _formatJsonEntry(String key, dynamic value, {required bool isLast}) {
    final jsonValue = jsonEncode(value);
    final comma = isLast ? '' : ',';

    // Handle special formatting for multiline strings or complex objects
    if (value is String && (value.contains('\n') || value.length > 80)) {
      // For long strings, keep them on one line for consistency
      return '  "$key": $jsonValue$comma';
    } else {
      return '  "$key": $jsonValue$comma';
    }
  }

  // Optional: Generate a report of unused translations
  Future<void> generateReport() async {
    final reportFile = File(path.join(projectRoot, 'translation_report.txt'));
    final buffer = StringBuffer();

    buffer.writeln('Translation Usage Report');
    buffer.writeln('Generated: ${DateTime.now()}');
    buffer.writeln('=' * 50);
    buffer.writeln();

    final arbFiles = await _getArbFiles();
    final usedKeys = await _getUsedTranslationKeys();

    for (final arbFile in arbFiles) {
      final content = arbFile.readAsStringSync();
      final translations = jsonDecode(content) as Map<String, dynamic>;

      final unusedKeys = translations.keys.where((key) => !key.startsWith('@') && !usedKeys.contains(key)).toList()
        ..sort();

      if (unusedKeys.isNotEmpty) {
        buffer.writeln('${path.basename(arbFile.path)}:');
        for (final key in unusedKeys) {
          buffer.writeln('  - $key: ${translations[key]}');
        }
        buffer.writeln();
      }
    }

    final totalUnused = buffer.toString().split('\n').where((line) => line.startsWith('  - ')).length;
    buffer.writeln('Total unused translations: $totalUnused');

    reportFile.writeAsStringSync(buffer.toString());
    print('📄 Report generated: ${reportFile.path}');
  }
}

// Main function to run the script
void main(List<String> arguments) async {
  final projectRoot = Directory.current.path;
  print('🚀 Starting translation cleanup for Flutter project at:');
  print('📂 $projectRoot');
  print('');

  final cleaner = TranslationCleaner(projectRoot);

  try {
    await cleaner.cleanArbFiles();
    print('');

    // Optionally generate a detailed report
    print('📊 Generating detailed report...');
    await cleaner.generateReport();
  } catch (e) {
    print('❌ Error during cleanup: $e');
    exit(1);
  }
}
