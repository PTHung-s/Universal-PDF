import java.awt.Color;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.*;
import org.apache.pdfbox.pdfparser.PDFStreamParser;
import org.apache.pdfbox.pdfwriter.ContentStreamWriter;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.common.*;
import org.apache.pdfbox.pdmodel.font.*;
import org.apache.pdfbox.pdmodel.graphics.image.*;
import org.apache.pdfbox.pdmodel.graphics.state.PDExtendedGraphicsState;
import org.apache.pdfbox.pdmodel.interactive.action.PDActionURI;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationLink;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.destination.PDPageFitDestination;
import org.apache.pdfbox.util.Matrix;

public final class Engine {
    private static final int LIMIT = 32 << 20;
    private final PDDocument doc;
    private final Map<String, String> args;
    private PDFont font;

    private Engine(PDDocument doc, Map<String, String> args) {
        this.doc = doc;
        this.args = args;
    }

    private static class Rejected extends IOException {
        Rejected(String reason) { super(reason); }
    }

    private static void require(boolean valid, String reason) throws Rejected {
        if (!valid) throw new Rejected(reason);
    }

    private static byte[] read(DataInputStream in, int max) throws IOException {
        int n = in.readInt();
        require(n > 0 && n <= max, "Invalid frame");
        byte[] data = new byte[n];
        in.readFully(data);
        return data;
    }

    public static void main(String[] unused) throws IOException {
        ProcessHandle.current().parent().ifPresent(parent ->
                parent.onExit().thenRun(() -> Runtime.getRuntime().halt(1)));
        ImageIO.setUseCache(false);
        DataInputStream in = new DataInputStream(new BufferedInputStream(System.in));
        DataOutputStream out = new DataOutputStream(new BufferedOutputStream(System.out));
        System.setOut(new PrintStream(OutputStream.nullOutputStream()));
        while (true) {
            int count;
            try { count = in.readInt(); } catch (EOFException end) { return; }
            require(count > 0 && count <= 16, "Invalid field count");
            Map<String, String> fields = new HashMap<>();
            for (int i = 0; i < count; i++) {
                String key = new String(read(in, 64), StandardCharsets.UTF_8);
                int max = key.equals("image_base64") ? 8 << 20 : 16384;
                int length = in.readInt();
                require(length >= 0 && length <= max && !fields.containsKey(key), "Invalid field");
                byte[] value = new byte[length];
                in.readFully(value);
                fields.put(key, new String(value, StandardCharsets.UTF_8));
            }
            byte[] data = read(in, LIMIT);
            byte[] result;
            int status = 0;
            try (PDDocument doc = Loader.loadPDF(data)) {
                result = new Engine(doc, fields).run();
            } catch (Exception e) {
                status = 1;
                String message = e instanceof Rejected ? e.getMessage() : "Invalid or unsupported PDF, image or font";
                result = message.getBytes(StandardCharsets.US_ASCII);
            }
            out.writeByte(status);
            out.writeInt(result.length);
            out.write(result);
            out.flush();
        }
    }

    private float number(String name) { return Float.parseFloat(args.get(name)); }

    private PDPage page(int index) throws IOException {
        require(index >= 1 && index <= doc.getNumberOfPages(), "Page out of range");
        return doc.getPage(index - 1);
    }

    private byte[] run() throws IOException {
        require(!doc.isEncrypted(), "Encrypted PDF");
        require(doc.getNumberOfPages() > 0 && doc.getNumberOfPages() <= 1500, "Invalid page count");
        String op = args.get("operation");
        // Also guard detached signature dictionaries omitted from the field tree.
        Set<COSDictionary> signatures = new LinkedHashSet<>();
        for (PDSignature sig : doc.getSignatureDictionaries()) signatures.add(sig.getCOSObject());
        COSDocument objects = doc.getDocument();
        require(objects.getXrefTable().size() <= 250000, "Too many objects");
        for (COSObjectKey key : objects.getXrefTable().keySet()) {
            if (objects.getObjectFromPool(key).getObject() instanceof COSDictionary dict
                    && dict.containsKey(COSName.BYTERANGE)) signatures.add(dict);
        }
        if (op.equals("pdf.inspect_signatures")) {
            StringJoiner entries = new StringJoiner(",", "{\"verified\":false,\"signatures\":[", "]}");
            require(signatures.size() <= 1024, "Too many signatures");
            for (COSDictionary dict : signatures) {
                int[] range = new PDSignature(dict).getByteRange();
                require(range == null || range.length <= 32, "Invalid signature range");
                entries.add("{\"byte_range\":" + Arrays.toString(range) + "}");
            }
            return entries.toString().getBytes(StandardCharsets.UTF_8);
        }
        require(signatures.isEmpty() && !doc.getDocumentCatalog().getCOSObject().containsKey(COSName.PERMS),
                "Editing would invalidate a signature or permissions");
        if (op.equals("pdf.add_watermark") || op.equals("pdf.add_page_numbers")) {
            int[] pages = args.containsKey("pages")
                    ? Arrays.stream(args.get("pages").split(",")).mapToInt(Integer::parseInt).toArray()
                    : java.util.stream.IntStream.rangeClosed(1, doc.getNumberOfPages()).toArray();
            for (int i = 0; i < pages.length; i++) {
                String text = op.equals("pdf.add_watermark") ? args.get("text")
                        : args.get("prefix") + (Integer.parseInt(args.get("start")) + i);
                draw(page(pages[i]), text, true);
            }
        } else {
            PDPage page = page(Integer.parseInt(args.get("page")));
            switch (op) {
                case "pdf.insert_text" -> draw(page, args.get("text"), false);
                case "pdf.insert_image" -> draw(page, null, false);
                case "pdf.insert_link" -> link(page);
                case "pdf.replace_text" -> replace(page);
                case "pdf.transform_content" -> transform(page);
                default -> throw new Rejected("Unknown operation");
            }
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        doc.save(new OutputStream() {
            public void write(int b) throws IOException {
                require(bytes.size() < LIMIT, "Output too large");
                bytes.write(b);
            }
            public void write(byte[] b, int off, int n) throws IOException {
                require(n <= LIMIT - bytes.size(), "Output too large");
                bytes.write(b, off, n);
            }
        });
        return bytes.toByteArray();
    }

    private PDRectangle region(PDPage page) throws IOException {
        PDRectangle crop = page.getCropBox();
        if (!args.containsKey("x0")) return crop;
        float x = number("x0"), y = number("y0"), right = number("x1"), top = number("y1");
        require(x < right && y < top && x >= crop.getLowerLeftX() && y >= crop.getLowerLeftY()
                && right <= crop.getUpperRightX() && top <= crop.getUpperRightY(), "Box outside page");
        return new PDRectangle(x, y, right - x, top - y);
    }

    private void link(PDPage page) throws IOException {
        PDAnnotationLink link = new PDAnnotationLink();
        link.setRectangle(region(page));
        if (args.containsKey("url")) {
            PDActionURI action = new PDActionURI();
            action.setURI(args.get("url"));
            link.setAction(action);
        } else {
            PDPageFitDestination target = new PDPageFitDestination();
            target.setPage(page(Integer.parseInt(args.get("target_page"))));
            link.setDestination(target);
        }
        var annotations = new ArrayList<>(page.getAnnotations());
        annotations.add(link);
        page.setAnnotations(annotations);
    }

    // Never append into an array shared with another page.
    private void detach(PDPage page) {
        List<PDStream> streams = new ArrayList<>();
        page.getContentStreams().forEachRemaining(streams::add);
        if (!streams.isEmpty()) page.setContents(streams);
    }

    private void transform(PDPage page) throws IOException {
        require(page.getAnnotations().isEmpty(), "Cannot move content separately from annotations");
        require(page.hasContents(), "No page content");
        detach(page);
        float s = number("scale");
        try (var stream = new PDPageContentStream(doc, page, PDPageContentStream.AppendMode.PREPEND, true)) {
            stream.transform(new Matrix(s, 0, 0, s, number("dx"), number("dy")));
        }
    }

    private PDFont font() throws IOException {
        if (font == null) font = PDType0Font.load(doc, new File("NotoSans-Regular.ttf"));
        return font;
    }

    private PDImageXObject image() throws IOException {
        byte[] bytes = Base64.getDecoder().decode(args.get("image_base64"));
        try (var in = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(in);
            require(readers.hasNext(), "Invalid image");
            var reader = readers.next();
            try {
                reader.setInput(in);
                int w = reader.getWidth(0), h = reader.getHeight(0);
                require(w > 0 && h > 0 && w <= 8192 && h <= 8192 && (long) w * h <= 12000000, "Image too large");
                return LosslessFactory.createFromImage(doc, reader.read(0));
            } finally { reader.dispose(); }
        }
    }

    private void draw(PDPage page, String text, boolean center) throws IOException {
        PDRectangle box = region(page);
        detach(page);
        try (var stream = new PDPageContentStream(doc, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
            float x = box.getLowerLeftX(), y = box.getLowerLeftY();
            if (text == null) {
                stream.drawImage(image(), x, y, box.getWidth(), box.getHeight());
                return;
            }
            float size = number("font_size");
            float width = font().getStringWidth(text) * size / 1000;
            float descent = -font.getFontDescriptor().getDescent() * size / 1000;
            float height = font.getFontDescriptor().getAscent() * size / 1000 + descent;
            require(width <= box.getWidth() && height <= box.getHeight(), "Text does not fit");
            if (center) {
                x += (box.getWidth() - width) / 2;
                y += !args.containsKey("bbox") && args.containsKey("start")
                        ? Math.min(18, box.getHeight() - height) : (box.getHeight() - height) / 2;
            }
            if (args.containsKey("opacity")) {
                var state = new PDExtendedGraphicsState();
                state.setNonStrokingAlphaConstant(number("opacity"));
                stream.setGraphicsStateParameters(state);
            }
            stream.setNonStrokingColor(Color.decode(args.get("color")));
            stream.beginText();
            stream.setFont(font, size);
            stream.newLineAtOffset(x, y + descent);
            stream.showText(text);
            stream.endText();
        }
    }

    private static final String UNSAFE = "Unsupported text layout or encoding";
    private record Match(int operator, int fontIndex, PDFont source, COSArray parts, int part, int start) {}

    private static String decode(PDFont source, byte[] raw) throws IOException {
        ByteArrayInputStream input = new ByteArrayInputStream(raw);
        StringBuilder decoded = new StringBuilder();
        while (input.available() > 0) {
            String glyph = source.toUnicode(source.readCode(input));
            require(glyph != null && !glyph.isEmpty() && decoded.length() < 1000000, UNSAFE);
            decoded.append(glyph);
        }
        return decoded.toString();
    }

    // Count even overlapping matches. A match never crosses a positioning adjustment.
    private Match locate(PDPage page, List<Object> tokens, String before) throws IOException {
        int wanted = Integer.parseInt(args.getOrDefault("occurrence", "0"));
        int count = 0, fontIndex = -1;
        Match match = null;
        boolean inText = false;
        for (int i = 0; i < tokens.size(); i++) {
            if (!(tokens.get(i) instanceof Operator op)) continue;
            switch (op.getName()) {
                case "BT" -> { require(!inText, UNSAFE); inText = true; fontIndex = -1; }
                case "ET" -> { require(inText, UNSAFE); inText = false; }
                case "Tf" -> fontIndex = i - 2;
                case "'", "\"", "BI", "BDC", "Tr", "Tc", "Tw", "gs", "Do" -> throw new Rejected(UNSAFE);
                case "Tj", "TJ" -> {
                    require(inText && fontIndex >= 0 && tokens.get(fontIndex) instanceof COSName
                            && tokens.get(fontIndex + 1) instanceof COSNumber size && size.floatValue() > 0, UNSAFE);
                    PDFont source = page.getResources().getFont((COSName) tokens.get(fontIndex));
                    require(source != null && !source.isVertical() && !(source instanceof PDType3Font), UNSAFE);
                    Object operand = tokens.get(i - 1);
                    COSArray parts = new COSArray();
                    if (op.getName().equals("Tj") && operand instanceof COSString string) parts.add(string);
                    else if (op.getName().equals("TJ") && operand instanceof COSArray array) parts = array;
                    else throw new Rejected(UNSAFE);
                    for (int j = 0; j < parts.size(); j++) {
                        if (parts.get(j) instanceof COSNumber) continue;
                        require(parts.get(j) instanceof COSString, UNSAFE);
                        String text = decode(source, ((COSString) parts.get(j)).getBytes());
                        for (int k = text.indexOf(before); k >= 0; k = text.indexOf(before, k + 1)) {
                            count++;
                            require(wanted != 0 || count == 1, "Ambiguous text");
                            if (wanted == 0 || wanted == count) match = new Match(i, fontIndex, source, parts, j, k);
                        }
                    }
                }
                default -> { if (inText && !Set.of("Td", "Tm", "TD", "T*", "TL").contains(op.getName())) throw new Rejected(UNSAFE); }
            }
        }
        require(!inText, UNSAFE);
        require(match != null, "No matching text occurrence");
        return match;
    }

    // Retain original glyph bytes and positioning on both sides. Switch fonts only
    // for replacement glyphs absent from a subset, then restore the original Tf.
    private void rewrite(PDPage page, List<Object> tokens, Match m, String before, String after) throws IOException {
        PDFont source = m.source();
        byte[] raw = ((COSString) m.parts().get(m.part())).getBytes();
        PDFont target = source;
        if (source instanceof PDType0Font) {
            require(source.getName().matches("[A-Z]{6}\\+NotoSans-Regular"), UNSAFE);
            target = font();
        } else {
            require(source.isStandard14() && Arrays.equals(raw, source.encode(decode(source, raw))), UNSAFE);
        }
        // Convert UTF-16 boundaries to byte offsets without splitting a ligature.
        ByteArrayInputStream input = new ByteArrayInputStream(raw);
        int start = -1, end = m.start() + before.length(), pos = 0;
        float width = 0;
        while (pos < end && input.available() > 0) {
            if (pos == m.start()) start = raw.length - input.available();
            int code = source.readCode(input);
            if (start >= 0) width += source.getWidth(code);
            pos += source.toUnicode(code).length();
        }
        require(start >= 0 && pos == end, UNSAFE);
        int stop = raw.length - input.available();
        float advance = target.getStringWidth(after);
        require(advance <= width, "Replacement wider than original");
        byte[] encoded = target.encode(after);
        COSArray left = new COSArray(), right = new COSArray(), replacement = new COSArray();
        for (int j = 0; j < m.part(); j++) left.add(m.parts().get(j));
        if (start > 0) left.add(new COSString(Arrays.copyOf(raw, start)));
        if (stop < raw.length) right.add(new COSString(Arrays.copyOfRange(raw, stop, raw.length)));
        for (int j = m.part() + 1; j < m.parts().size(); j++) right.add(m.parts().get(j));
        replacement.add(new COSString(encoded));
        // TJ subtracts this number in thousandths of an em from the next position.
        boolean terminal = right.size() == 0 && m.operator() + 1 < tokens.size()
                && tokens.get(m.operator() + 1) instanceof Operator next && next.getName().equals("ET");
        if (!terminal && advance < width) replacement.add(new COSFloat(advance - width));
        List<Object> edited = new ArrayList<>();
        Operator show = Operator.getOperator("TJ");
        if (left.size() > 0) Collections.addAll(edited, left, show);
        if (source != target) {
            // Resources and their font dictionary may be shared with another page.
            COSDictionary resources = new COSDictionary(page.getResources().getCOSObject());
            resources.setItem(COSName.FONT, new COSDictionary(resources.getCOSDictionary(COSName.FONT)));
            page.setResources(new PDResources(resources));
            Collections.addAll(edited, page.getResources().add(target), tokens.get(m.fontIndex() + 1), Operator.getOperator("Tf"));
            after.codePoints().forEach(target::addToSubset);
            target.subset();
        }
        Collections.addAll(edited, replacement, show);
        if (source != target) edited.addAll(tokens.subList(m.fontIndex(), m.fontIndex() + 3));
        if (right.size() > 0) Collections.addAll(edited, right, show);
        tokens.subList(m.operator() - 1, m.operator() + 1).clear();
        tokens.addAll(m.operator() - 1, edited);
    }

    private void replace(PDPage page) throws IOException {
        String before = args.get("old_text"), after = args.get("new_text");
        require(!before.equals(after), "No change");
        PDFStreamParser parser = new PDFStreamParser(page);
        List<Object> tokens = new ArrayList<>();
        try {
            Object token;
            while ((token = parser.parseNextToken()) != null) {
                require(tokens.size() < 250000, "Content too complex");
                tokens.add(token);
            }
        } finally { parser.close(); }
        rewrite(page, tokens, locate(page, tokens, before), before, after);
        PDStream result = new PDStream(doc);
        try (OutputStream out = result.createOutputStream(COSName.FLATE_DECODE)) {
            new ContentStreamWriter(out).writeTokens(tokens);
        }
        page.setContents(result);
    }
}
