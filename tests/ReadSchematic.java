// Optional independent check for files created by tests/project.mjs.
// Requires the user's own Java 26.4 client classpath and Litematica.
import java.nio.file.Path;
import net.minecraft.nbt.*;
import fi.dy.masa.litematica.schematic.container.LitematicaBitArray;

class ReadSchematic {
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("Invalid exported schematic");
    }

    public static void main(String[] args) throws Exception {
        for (String name : args) {
            CompoundTag tree = NbtIo.readCompressed(Path.of(name), NbtAccounter.create(64L << 20));
            check(tree.getIntOr("Version", -1) == 7 && tree.getIntOr("SubVersion", -1) == 1);
            check(tree.getIntOr("MinecraftDataVersion", -1) == 4189);
            CompoundTag meta = tree.getCompoundOrEmpty("Metadata");
            check(meta.getStringOr("Name","").equals("空白🔧"));
            check(meta.getStringOr("Author","").equals("离线测试"));
            check(meta.get("TimeCreated") instanceof LongTag);
            CompoundTag region = tree.getCompoundOrEmpty("Regions").getCompoundOrEmpty("Region");
            ListTag palette = region.getListOrEmpty("BlockStatePalette");
            int size = meta.getIntOr("TotalVolume", 0);
            check(size == 7 * 4 * 7);
            int bits = Math.max(2, 32 - Integer.numberOfLeadingZeros(palette.size() - 1));
            long[] data = region.getLongArray("BlockStates").orElseThrow();
            LitematicaBitArray states = new LitematicaBitArray(bits, size, data);
            boolean blank = name.endsWith("blank.litematic");
            for (int i = 0; i < size; i++) {
                String id = palette.getCompoundOrEmpty(states.getAt(i)).getStringOr("Name", "");
                String expected = blank ? "air" : (i == 24 ? "stone" : i == 73 ? "rail" : "air");
                check(id.equals("minecraft:" + expected));
            }
            check(meta.getIntOr("TotalBlocks", -1) == (blank ? 0 : 2));
            ListTag entities = region.getListOrEmpty("Entities");
            check(entities.size() == (blank ? 0 : 2));
            if (!blank) {
                CompoundTag cart = entities.getCompoundOrEmpty(0);
                check(cart.getListOrEmpty("Pos").get(1) instanceof DoubleTag);
                check(cart.getListOrEmpty("Pos").getDoubleOr(1,0) == 1.0625);
                check(cart.getListOrEmpty("Motion").getDoubleOr(0,0) == 0.25);
                check(cart.getListOrEmpty("Rotation").get(0) instanceof FloatTag);
                CompoundTag stack = cart.getListOrEmpty("Items").getCompoundOrEmpty(0);
                check(stack.get("Slot") instanceof ByteTag && stack.getIntOr("Slot", -1) == 3);
                check(stack.get("count") instanceof IntTag && stack.getIntOr("count", 0) == 5);
                check(entities.getCompoundOrEmpty(1).get("Small") instanceof ByteTag);
            }
            System.out.println("PASS Minecraft NbtIo + LitematicaBitArray " + name);
        }
    }
}
