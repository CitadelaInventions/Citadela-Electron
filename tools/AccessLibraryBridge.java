import io.github.spannm.jackcess.Column;
import io.github.spannm.jackcess.ColumnBuilder;
import io.github.spannm.jackcess.DataType;
import io.github.spannm.jackcess.Database;
import io.github.spannm.jackcess.DatabaseBuilder;
import io.github.spannm.jackcess.Index;
import io.github.spannm.jackcess.Relationship;
import io.github.spannm.jackcess.RelationshipBuilder;
import io.github.spannm.jackcess.Row;
import io.github.spannm.jackcess.Table;
import io.github.spannm.jackcess.TableBuilder;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Converts Citadela's constrained table exchange to a real Access database.
 * The Electron process owns validation of component semantics; this bridge
 * only translates table structure, rows, primary keys, and relationships.
 */
public final class AccessLibraryBridge {
  private static final List<String> TABLE_NAMES = List.of(
      "ComponentTypes", "Pins", "DefaultParameters", "CustomParts",
      "CustomParameters", "BehaviorModules");
  private static final Set<String> TABLES = Set.copyOf(TABLE_NAMES);
  private static final int MAX_ROWS_PER_TABLE = 100_000;
  private static final long MAX_EXCHANGE_FILE_BYTES = 32_000_000;
  private static final long MAX_DATABASE_BYTES = 100_000_000;

  private record ColumnSpec(String name, DataType type, boolean primaryKey) {}
  private record Relation(String parentTable, String childTable,
      String parentColumn, String childColumn) {}

  private AccessLibraryBridge() {}

  public static void main(String[] args) {
    try {
      if (args.length != 3 || (!"export".equals(args[0]) && !"import".equals(args[0]))) {
        throw new IllegalArgumentException(
            "Usage: AccessLibraryBridge export <exchange-directory> <output.accdb> "
            + "or import <input.accdb> <exchange-directory>");
      }
      if ("export".equals(args[0])) {
        exportDatabase(Path.of(args[1]), Path.of(args[2]));
      } else {
        importDatabase(Path.of(args[1]), Path.of(args[2]));
      }
    } catch (Exception error) {
      System.err.println("Access database bridge: " + error.getMessage());
      System.exit(1);
    }
  }

  private static String identifier(String value, String kind) {
    if (value == null || !value.matches("[A-Za-z][A-Za-z0-9_]{0,62}")) {
      throw new IllegalArgumentException(kind + " must use letters, numbers, and underscores: " + value);
    }
    return value;
  }

  private static String[] fields(String line, int count, String source) {
    String[] result = line.split("\\t", -1);
    if (result.length != count) {
      throw new IllegalArgumentException(source + " needs " + count + " tab-separated fields.");
    }
    return result;
  }

  private static boolean primaryKeyFlag(String value) {
    return switch (value.toLowerCase(Locale.ROOT)) {
      case "1", "true", "yes" -> true;
      case "0", "false", "no" -> false;
      default -> throw new IllegalArgumentException("Invalid primary-key flag: " + value);
    };
  }

  private static DataType exchangeType(String value) {
    return switch (value) {
      case "TEXT" -> DataType.TEXT;
      case "MEMO" -> DataType.MEMO;
      case "DOUBLE" -> DataType.DOUBLE;
      case "LONG" -> DataType.LONG;
      case "BOOLEAN" -> DataType.BOOLEAN;
      default -> throw new IllegalArgumentException("Unsupported Access column type: " + value);
    };
  }

  private static String exchangeType(DataType type) {
    return switch (type) {
      case TEXT -> "TEXT";
      case MEMO -> "MEMO";
      case DOUBLE -> "DOUBLE";
      case LONG -> "LONG";
      case BOOLEAN -> "BOOLEAN";
      default -> throw new IllegalArgumentException("Unsupported Access column type: " + type);
    };
  }

  private static void checkFile(Path file, long maxBytes) throws IOException {
    if (!Files.isRegularFile(file)) throw new IOException("Required file is missing: " + file);
    if (Files.size(file) > maxBytes) throw new IOException("File is too large: " + file);
  }

  private static Map<String, List<ColumnSpec>> readSchema(Path directory) throws IOException {
    Path file = directory.resolve("schema.tsv");
    checkFile(file, MAX_EXCHANGE_FILE_BYTES);
    Map<String, List<ColumnSpec>> schema = new LinkedHashMap<>();
    Map<String, Set<String>> seenColumns = new LinkedHashMap<>();
    for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
      if (line.isEmpty()) continue;
      String[] parts = fields(line, 4, "schema.tsv");
      String table = identifier(parts[0], "Table name");
      String column = identifier(parts[1], "Column name");
      if (!TABLES.contains(table)) throw new IllegalArgumentException("Unexpected table: " + table);
      String folded = column.toLowerCase(Locale.ROOT);
      if (!seenColumns.computeIfAbsent(table, ignored -> new HashSet<>()).add(folded)) {
        throw new IllegalArgumentException("Duplicate column: " + table + "." + column);
      }
      schema.computeIfAbsent(table, ignored -> new ArrayList<>())
          .add(new ColumnSpec(column, exchangeType(parts[2]), primaryKeyFlag(parts[3])));
    }
    if (!schema.keySet().equals(TABLES)) {
      throw new IllegalArgumentException("The library database needs exactly the six Citadela tables.");
    }
    for (String table : TABLE_NAMES) {
      List<ColumnSpec> columns = schema.get(table);
      if (columns.size() > 64 || columns.stream().noneMatch(ColumnSpec::primaryKey)) {
        throw new IllegalArgumentException(table + " needs a primary key and at most 64 columns.");
      }
    }
    return schema;
  }

  private static List<Relation> readRelations(Path directory,
      Map<String, List<ColumnSpec>> schema) throws IOException {
    Path file = directory.resolve("relationships.tsv");
    if (!Files.exists(file)) return List.of();
    checkFile(file, MAX_EXCHANGE_FILE_BYTES);
    List<Relation> relations = new ArrayList<>();
    Set<String> seen = new HashSet<>();
    for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
      if (line.isEmpty()) continue;
      String[] parts = fields(line, 4, "relationships.tsv");
      Relation relation = new Relation(identifier(parts[0], "Parent table"),
          identifier(parts[1], "Child table"),
          identifier(parts[2], "Parent column"), identifier(parts[3], "Child column"));
      if (!schema.containsKey(relation.parentTable) || !schema.containsKey(relation.childTable)
          || schema.get(relation.parentTable).stream().noneMatch(column ->
              column.name.equalsIgnoreCase(relation.parentColumn))
          || schema.get(relation.childTable).stream().noneMatch(column ->
              column.name.equalsIgnoreCase(relation.childColumn))) {
        throw new IllegalArgumentException("Unknown relationship endpoint: " + line);
      }
      if (!seen.add(line.toLowerCase(Locale.ROOT))) {
        throw new IllegalArgumentException("Duplicate relationship: " + line);
      }
      relations.add(relation);
    }
    return relations;
  }

  private static Object decodeValue(String encoded, DataType type) {
    if ("-".equals(encoded)) return null;
    String value;
    try {
      value = new String(Base64.getDecoder().decode(encoded), StandardCharsets.UTF_8);
    } catch (IllegalArgumentException error) {
      throw new IllegalArgumentException("A row contains invalid Base64 data.", error);
    }
    try {
      return switch (type) {
        case TEXT, MEMO -> value;
        case DOUBLE -> {
          double parsed = Double.parseDouble(value);
          if (!Double.isFinite(parsed)) throw new NumberFormatException("not finite");
          yield parsed;
        }
        case LONG -> Integer.parseInt(value);
        case BOOLEAN -> {
          if ("true".equalsIgnoreCase(value) || "1".equals(value)) yield true;
          if ("false".equalsIgnoreCase(value) || "0".equals(value)) yield false;
          throw new IllegalArgumentException("Boolean values must be true or false.");
        }
        default -> throw new IllegalArgumentException("Unsupported row type: " + type);
      };
    } catch (NumberFormatException error) {
      throw new IllegalArgumentException("Invalid " + type + " value in a row: " + value, error);
    }
  }

  private static String encodeValue(Object value, DataType type) {
    if (value == null) return "-";
    String text;
    if (type == DataType.BOOLEAN) text = Boolean.TRUE.equals(value) ? "true" : "false";
    else text = String.valueOf(value);
    return Base64.getEncoder().encodeToString(text.getBytes(StandardCharsets.UTF_8));
  }

  private static void loadRows(Path directory, String tableName,
      List<ColumnSpec> columns, Table table) throws IOException {
    Path file = directory.resolve(tableName + ".rows");
    checkFile(file, MAX_EXCHANGE_FILE_BYTES);
    try (BufferedReader input = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
      String line;
      int rowCount = 0;
      while ((line = input.readLine()) != null) {
        if (++rowCount > MAX_ROWS_PER_TABLE) {
          throw new IOException("Too many rows in " + tableName + ".");
        }
        String[] parts = fields(line, columns.size(), tableName + ".rows");
        Object[] values = new Object[parts.length];
        for (int index = 0; index < parts.length; index += 1) {
          values[index] = decodeValue(parts[index], columns.get(index).type);
        }
        table.addRow(values);
      }
    }
  }

  private static void exportDatabase(Path directory, Path output) throws IOException {
    Map<String, List<ColumnSpec>> schema = readSchema(directory);
    List<Relation> relations = readRelations(directory, schema);
    Path parent = output.toAbsolutePath().getParent();
    if (parent == null || !Files.isDirectory(parent)) {
      throw new IOException("The destination folder does not exist: " + output);
    }
    Path temporary = Files.createTempFile(parent, "citadela-access-", ".accdb");
    Files.delete(temporary);
    try {
      try (Database database = DatabaseBuilder.newDatabase(temporary)
          .withFileFormat(Database.FileFormat.V2016).withAutoSync(false).create()) {
        for (String tableName : TABLE_NAMES) {
          List<ColumnSpec> columns = schema.get(tableName);
          TableBuilder builder = new TableBuilder(tableName);
          List<String> primaryKey = new ArrayList<>();
          for (ColumnSpec column : columns) {
            ColumnBuilder field = new ColumnBuilder(column.name, column.type);
            if (column.type == DataType.TEXT) field.withLengthInUnits(255);
            builder.addColumn(field);
            if (column.primaryKey) primaryKey.add(column.name);
          }
          builder.withPrimaryKey(primaryKey.toArray(String[]::new));
          Table table = builder.toTable(database);
          loadRows(directory, tableName, columns, table);
        }
        for (Relation relation : relations) {
          new RelationshipBuilder(relation.parentTable, relation.childTable)
              .addColumns(relation.parentColumn, relation.childColumn)
              .withReferentialIntegrity().toRelationship(database);
        }
        database.flush();
      }
      try {
        Files.move(temporary, output, StandardCopyOption.ATOMIC_MOVE,
            StandardCopyOption.REPLACE_EXISTING);
      } catch (AtomicMoveNotSupportedException error) {
        Files.move(temporary, output, StandardCopyOption.REPLACE_EXISTING);
      }
    } finally {
      Files.deleteIfExists(temporary);
    }
    System.out.println("Exported Access database: " + output);
  }

  private static void importDatabase(Path input, Path directory) throws IOException {
    checkFile(input, MAX_DATABASE_BYTES);
    Files.createDirectories(directory);
    try (Database database = DatabaseBuilder.open(input)) {
      Set<String> names = database.getTableNames();
      for (String expected : TABLE_NAMES) {
        if (names.stream().noneMatch(name -> name.equalsIgnoreCase(expected))) {
          throw new IOException("Missing Citadela table: " + expected);
        }
      }
      StringBuilder schema = new StringBuilder();
      for (String tableName : TABLE_NAMES) {
        Table table = database.getTable(tableName);
        Set<String> keyColumns = new LinkedHashSet<>();
        for (Index index : table.getIndexes()) {
          if (index.isPrimaryKey()) {
            for (Index.Column column : index.getColumns()) {
              keyColumns.add(column.getName().toLowerCase(Locale.ROOT));
            }
          }
        }
        if (keyColumns.isEmpty()) throw new IOException("Missing primary key: " + tableName);
        List<? extends Column> columns = table.getColumns();
        if (columns.size() > 64) throw new IOException("Too many columns in " + tableName);
        for (Column column : columns) {
          identifier(column.getName(), "Column name");
          schema.append(tableName).append('\t').append(column.getName()).append('\t')
              .append(exchangeType(column.getType())).append('\t')
              .append(keyColumns.contains(column.getName().toLowerCase(Locale.ROOT)) ? '1' : '0')
              .append('\n');
        }
        Path rowsPath = directory.resolve(tableName + ".rows");
        try (BufferedWriter rows = Files.newBufferedWriter(rowsPath, StandardCharsets.UTF_8)) {
          int rowCount = 0;
          for (Row row : table) {
            if (++rowCount > MAX_ROWS_PER_TABLE) {
              throw new IOException("Too many rows in " + tableName);
            }
            for (int index = 0; index < columns.size(); index += 1) {
              if (index > 0) rows.write('\t');
              Column column = columns.get(index);
              rows.write(encodeValue(row.get(column.getName()), column.getType()));
            }
            rows.newLine();
          }
        }
      }
      Files.writeString(directory.resolve("schema.tsv"), schema, StandardCharsets.UTF_8);
      StringBuilder relationships = new StringBuilder();
      for (Relationship relation : database.getRelationships()) {
        String parent = relation.getFromTable().getName();
        String child = relation.getToTable().getName();
        if (!TABLES.contains(parent) || !TABLES.contains(child)) continue;
        if (relation.getFromColumns().size() != 1 || relation.getToColumns().size() != 1) {
          throw new IOException("Composite relationships are not supported: " + relation.getName());
        }
        relationships.append(parent).append('\t').append(child).append('\t')
            .append(relation.getFromColumns().get(0).getName()).append('\t')
            .append(relation.getToColumns().get(0).getName()).append('\n');
      }
      Files.writeString(directory.resolve("relationships.tsv"), relationships, StandardCharsets.UTF_8);
    }
    System.out.println("Imported Access database: " + input);
  }
}
