// Optional independent format check. Pass the two-platform demo, the
// resolved copy (B), the 320FTL merge, then the 960FTL rotation.
import java.nio.file.Path;
import java.util.*;
import net.minecraft.nbt.*;
import fi.dy.masa.litematica.schematic.container.LitematicaBitArray;

class ReadRegions {
    private static void check(boolean ok, String why) {
        if (!ok) throw new AssertionError(why);
    }

    static CompoundTag areas(String path, int count) throws Exception {
        var root = NbtIo.readCompressed(Path.of(path), NbtAccounter.create(64L << 20));
        var areas = root.getCompoundOrEmpty("Regions");
        check(areas.size() == count, "region count");
        return areas;
    }

    static int coord(CompoundTag v, int i) {
        return v.getIntOr("xyz".substring(i, i + 1), Integer.MIN_VALUE);
    }

    static String at(CompoundTag r, int... p) {
        var origin = r.getCompoundOrEmpty("Position");
        var size = r.getCompoundOrEmpty("Size");
        int[] dims = new int[3];
        for (int i = 0; i < 3; i++) {
            int n = coord(size, i);
            dims[i] = Math.abs(n);
            p[i] -= coord(origin, i) + Math.min(0, n + 1);
            check(p[i] >= 0 && p[i] < dims[i], "point outside cuboid");
        }
        var palette = r.getListOrEmpty("BlockStatePalette");
        int bits = Math.max(2, 32 - Integer.numberOfLeadingZeros(palette.size() - 1));
        var data = r.getLongArray("BlockStates").orElseThrow();
        var states = new LitematicaBitArray(bits, dims[0] * dims[1] * dims[2], data);
        int idx = p[0] + dims[0] * (p[2] + dims[2] * p[1]);
        return palette.getCompoundOrEmpty(states.getAt(idx)).getStringOr("Name", "");
    }

    public static void main(String[] args) throws Exception {
        for (int i = 0; i < 2; i++) {
            var demo = areas(args[i], 2);
            var a = demo.getCompoundOrEmpty("A · 浅蓝平台");
            var b = demo.getCompoundOrEmpty("B · 橙色平台");
            check(at(a,4,1,0).equals("minecraft:gray_stained_glass"), "glass A");
            check(at(b,4,1,0).equals(i == 0 ? "minecraft:gray_stained_glass" : "minecraft:air"), "glass B");
            check(at(a,5,1,4).equals(i == 0 ? "minecraft:chest" : "minecraft:air"), "chest A");
            check(a.getListOrEmpty("TileEntities").size() == 1 - i, "A inventory removed");
            check(at(b,5,1,4).equals("minecraft:chest"), "chest B");
            var tile = b.getListOrEmpty("TileEntities").getCompoundOrEmpty(0);
            var item = tile.getListOrEmpty("Items").getCompoundOrEmpty(0);
            check(tile.getIntOr("x",-1) == 1 && item.getIntOr("count",-1) == 9, "B inventory");
            check(item.get("Slot") instanceof ByteTag && item.get("count") instanceof IntTag, "item widths");
        }
        var merged = areas(args[2], 2);
        check(at(merged.getCompoundOrEmpty("320FTL-BED-A"),140,99,29).equals("minecraft:gray_stained_glass"), "320 A");
        check(at(merged.getCompoundOrEmpty("320FTL-BED-B"),140,99,29).equals("minecraft:air"), "320 B");
        var rotated = areas(args[3], 1);
        var r = rotated.getCompoundOrEmpty(rotated.keySet().iterator().next());
        var origin = r.getCompoundOrEmpty("Position");
        var frames = r.getListOrEmpty("Entities");
        var tiles = new TreeSet<String>();
        for (int j = 0; j < frames.size(); j++) {
            var e = frames.getCompoundOrEmpty(j);
            check(e.getStringOr("id","").equals("minecraft:item_frame"),"expected item frame");
            var pos = e.getListOrEmpty("Pos");
            var tile = new int[3];
            for (int k = 0; k < 3; k++) {
                int local = e.getIntOr("Tile" + "XYZ".charAt(k), Integer.MIN_VALUE);
                check(pos.get(k) instanceof DoubleTag, "Pos type");
                check(pos.getDoubleOr(k,0) == local + (k == 1 ? 0.03125 : 0.5), "frame anchor");
                tile[k] = local + coord(origin,k);
            }
            tiles.add(tile[0]+","+tile[1]+","+tile[2]);
        }
        check(frames.size() == 4 && tiles.equals(Set.of("68,29,137","68,29,136","68,29,135","67,29,137")), "rotated frame cells");
        System.out.println("PASS 26.4 NbtIo and LitematicaBitArray: two platforms, resolved inventory, merged glass, four frame anchors");
    }
}
